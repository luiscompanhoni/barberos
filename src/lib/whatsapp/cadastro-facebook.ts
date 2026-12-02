export type SdkFacebook = {
  init(opcoes: Record<string, unknown>): void;
  login(retorno: (resultado: { authResponse?: { code?: string } | null } | undefined) => void, opcoes: Record<string, unknown>): void;
};

export type JanelaFacebook = Window & { FB?: SdkFacebook; fbAsyncInit?: () => void };
type ContaMeta = { wabaId: string; phoneNumberId?: string };
const cargas = new WeakMap<JanelaFacebook, Promise<SdkFacebook>>();
const configuracoes = new WeakMap<SdkFacebook, string>();
const erroSdk = "Não consegui carregar o Facebook. Confira a conexão e se o navegador está bloqueando o Facebook.";
const idMeta = (id: unknown): id is string => typeof id === "string" && /^\d{5,25}$/.test(id);

function baixar(janela: JanelaFacebook, documento: Document) {
  if (janela.FB) return Promise.resolve(janela.FB);
  const emCurso = cargas.get(janela);
  if (emCurso) return emCurso;

  const carga = new Promise<SdkFacebook>((resolver, rejeitar) => {
    const previo = janela.fbAsyncInit;
    const script = documento.createElement("script");
    const limpar = () => {
      clearTimeout(prazo);
      if (janela.fbAsyncInit === inicializou) janela.fbAsyncInit = previo;
      script.onload = script.onerror = null;
    };
    const falhou = () => {
      limpar();
      script.remove();
      rejeitar(new Error(erroSdk));
    };
    const pronto = () => {
      if (!janela.FB) return falhou();
      limpar();
      resolver(janela.FB);
    };
    const inicializou = () => {
      try { previo?.(); } finally { pronto(); }
    };
    const prazo = setTimeout(falhou, 10000);
    janela.fbAsyncInit = inicializou;
    script.src = "https://connect.facebook.net/pt_BR/sdk.js";
    script.async = true;
    script.crossOrigin = "anonymous";
    script.onload = pronto;
    script.onerror = falhou;
    try { documento.body.appendChild(script); } catch { falhou(); }
  }).catch((erro: unknown) => {
    cargas.delete(janela);
    throw erro;
  });
  cargas.set(janela, carga);
  return carga;
}

/** Prepara o SDK antes do clique que abre a janela do Facebook. */
export async function prepararFacebook(appId: string, versao: string, janela = window as JanelaFacebook, documento = document) {
  const sdk = await baixar(janela, documento);
  const chave = `${appId}:${versao}`;
  if (configuracoes.get(sdk) !== chave) {
    sdk.init({ appId, autoLogAppEvents: true, xfbml: false, version: versao });
    configuracoes.set(sdk, chave);
  }
  return sdk;
}

function lerEventoMeta(ev: MessageEvent<unknown>) {
  try {
    const { hostname, protocol, port } = new URL(ev.origin);
    if (protocol !== "https:" || port || (hostname !== "facebook.com" && !hostname.endsWith(".facebook.com"))) return null;
    const d = (typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data) as {
      type?: unknown; event?: unknown; data?: { waba_id?: unknown; phone_number_id?: unknown; error_message?: unknown };
    } | null;
    return d?.type === "WA_EMBEDDED_SIGNUP" ? d : null;
  } catch {
    return null;
  }
}

/** O SDK só pode abrir o pop-up durante o clique. Os dois retornos da Meta podem chegar em qualquer ordem. */
export function iniciarCadastroFacebook(sdk: SdkFacebook, configId: string, abortar: AbortSignal, janela: Window = window) {
  return new Promise<ContaMeta & { code: string }>((resolver, rejeitar) => {
    if (abortar.aborted) { rejeitar(new DOMException("Conexão cancelada.", "AbortError")); return; }
    let codigo: string | undefined;
    let conta: ContaMeta | undefined;
    let encerrou = false;
    let prazo: ReturnType<typeof setTimeout>;

    function limpar() {
      encerrou = true;
      clearTimeout(prazo);
      janela.removeEventListener("message", ouvir);
      abortar.removeEventListener("abort", cancelou);
    }
    function falhou(mensagem: string) {
      limpar();
      rejeitar(new Error(mensagem));
    }
    function cancelou() {
      limpar();
      rejeitar(new DOMException("Conexão cancelada.", "AbortError"));
    }
    function esperar(ms: number, mensagem: string) {
      clearTimeout(prazo);
      prazo = setTimeout(() => falhou(mensagem), ms);
    }
    function concluirSePronto() {
      if (!codigo || !conta) return false;
      limpar();
      resolver({ code: codigo, ...conta });
      return true;
    }
    function ouvir(ev: MessageEvent<unknown>) {
      const d = lerEventoMeta(ev);
      if (!d) return;
      if (d.event === "CANCEL" || d.event === "ERROR") {
        const aviso = d.data?.error_message;
        falhou(typeof aviso === "string" && aviso.trim() ? aviso.slice(0, 400) : "A conexão foi interrompida no Facebook. Tente novamente.");
        return;
      }
      if (conta || !["FINISH", "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", "FINISH_ONLY_WABA"].includes(String(d.event))) return;
      const wabaId = d.data?.waba_id;
      const phoneNumberId = d.data?.phone_number_id ?? undefined;
      if (!idMeta(wabaId) || (phoneNumberId !== undefined && !idMeta(phoneNumberId))) return;
      conta = { wabaId, phoneNumberId };
      if (!concluirSePronto()) esperar(15000, "O Facebook não enviou a autorização. Abra a janela de novo e toque em Concluir até o fim.");
    }

    janela.addEventListener("message", ouvir);
    abortar.addEventListener("abort", cancelou, { once: true });
    esperar(300000, "A janela do Facebook não respondeu. Confira se os pop-ups estão permitidos e feche a janela anterior antes de tentar de novo.");
    try {
      sdk.login((r) => {
        if (encerrou || codigo) return;
        const recebido = r?.authResponse?.code;
        if (typeof recebido !== "string" || recebido.length < 10 || recebido.length > 2000) {
          falhou("O Facebook não devolveu a autorização. Abra a janela de novo e toque em Concluir até o fim.");
          return;
        }
        codigo = recebido;
        if (!concluirSePronto()) esperar(15000, "O Facebook autorizou o acesso, mas não enviou os dados da conta. Tente conectar novamente.");
      }, {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
      });
    } catch {
      falhou("Não consegui abrir a janela do Facebook. Confira se os pop-ups estão permitidos e tente de novo.");
    }
  });
}

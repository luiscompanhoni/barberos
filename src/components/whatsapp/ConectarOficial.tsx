"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { api } from "@/lib/cliente-api";
import { iniciarCadastroFacebook, prepararFacebook, type SdkFacebook } from "@/lib/whatsapp/cadastro-facebook";

export type Cadastro = { appId: string; configId: string; versao: string };
type DadosCadastro = Awaited<ReturnType<typeof iniciarCadastroFacebook>>;
const mensagemDaFalha = (erro: unknown, padrao: string) => erro instanceof Error ? erro.message : padrao;

async function concluirNoServidor(body: DadosCadastro) {
  let prazo: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<never>((_, rejeitar) => {
    prazo = setTimeout(() => rejeitar(new Error("A confirmação demorou. Atualize o painel para conferir se a conta foi conectada antes de tentar novamente.")), 60000);
  });
  try {
    return await Promise.race([
      api<{ sincronizacaoErro: string | null; jaConectado?: boolean }>("/api/whatsapp/oficial", { method: "POST", body }),
      limite,
    ]);
  } finally {
    clearTimeout(prazo);
  }
}

/**
 * Cadastro incorporado da Meta com coexistencia: o dono escolhe o WhatsApp Business do celular,
 * confirma no app e o BarberOS recebe o codigo (vale 30 s) e a conta para concluir no servidor.
 */
export function ConectarOficial({ cadastro, onConectado }: { cadastro: Cadastro; onConectado: () => void }) {
  const { appId, configId, versao } = cadastro;
  const [sdk, setSdk] = useState<SdkFacebook | null>(null);
  const [erroSdk, setErroSdk] = useState<string | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  const [fase, setFase] = useState<"meta" | "servidor" | null>(null);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const tentativa = useRef<AbortController | null>(null);

  useEffect(() => {
    let ativo = true;
    prepararFacebook(appId, versao).then(
      fb => { if (ativo) setSdk(fb); },
      erro => { if (ativo) setErroSdk(mensagemDaFalha(erro, "Não consegui carregar o Facebook.")); },
    );
    return () => {
      ativo = false;
      tentativa.current?.abort();
      tentativa.current = null;
    };
  }, [appId, versao, recarregar]);

  async function conectar() {
    if (!sdk || tentativa.current) return;
    const atual = new AbortController();
    tentativa.current = atual;
    setAviso(null);
    setFase("meta");
    try {
      const dados = await iniciarCadastroFacebook(sdk, configId, atual.signal);
      if (tentativa.current !== atual) return;
      setFase("servidor");
      const r = await concluirNoServidor(dados);
      if (tentativa.current !== atual) return;
      setAviso({
        ok: !r.sincronizacaoErro,
        texto: r.jaConectado ? "Este número já está conectado pela API oficial no cartão WhatsApp oficial do Leonel."
          : r.sincronizacaoErro
          ? `Conectado, mas a cópia do histórico falhou: ${r.sincronizacaoErro}`
          : "Conectado! Deixe o WhatsApp Business aberto no celular por alguns minutos enquanto as conversas são copiadas.",
      });
      onConectado();
    } catch (erro) {
      if (tentativa.current === atual) setAviso({ ok: false, texto: atual.signal.aborted
        ? "Conexão cancelada. Feche a janela anterior do Facebook antes de tentar novamente."
        : mensagemDaFalha(erro, "Não consegui concluir a conexão com o Facebook.") });
    } finally {
      if (tentativa.current === atual) {
        tentativa.current = null;
        setFase(null);
      }
    }
  }

  const carregandoSdk = !sdk && !erroSdk;
  const ocupado = Boolean(fase) || carregandoSdk;
  const textoBotao = fase === "meta" ? "Aguardando o Facebook…"
    : fase === "servidor" ? "Confirmando a conta…"
      : erroSdk ? "Tentar carregar o Facebook" : carregandoSdk ? "Carregando o Facebook…" : "Conectar com o Facebook";

  return (
    <section className="cartao space-y-3">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 shrink-0 text-ouro" size={20} />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Conectar a API oficial mantendo o celular</h2>
          <p className="text-sm text-zinc-500">
            O número continua no WhatsApp Business do celular e passa a funcionar também pela API da Meta.
            Se algum aparelho for desconectado nesse processo, dá pra conectá-lo de novo pelo celular.
          </p>
        </div>
      </div>
      <ol className="space-y-1 text-sm text-zinc-600">
        <li>1. Tenha o celular da barbearia em mãos, com o WhatsApp Business aberto.</li>
        <li>2. Entre com o Facebook e escolha <b>conectar o WhatsApp Business existente</b>.</li>
        <li>3. Confirme a mensagem que chega no app, cole o código e toque em <b>Concluir</b>.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primario" disabled={ocupado} aria-busy={ocupado} onClick={erroSdk
          ? () => { setErroSdk(null); setRecarregar(n => n + 1); } : conectar}>
          {ocupado ? <Loader2 className="animate-spin" size={16} /> : <ShieldCheck size={16} />} {textoBotao}
        </button>
        {fase === "meta" && <button type="button" className="btn-secundario" onClick={() => tentativa.current?.abort()}>Cancelar</button>}
      </div>
      {fase === "meta" && <p role="status" className="text-sm text-zinc-600">Se a janela do Facebook não abrir, confira se este site pode abrir pop-ups.</p>}
      {erroSdk && <p role="alert" className="text-sm text-red-600">{erroSdk}</p>}
      {aviso && <p role={aviso.ok ? "status" : "alert"} className={`text-sm ${aviso.ok ? "text-emerald-600" : "text-red-600"}`}>{aviso.texto}</p>}
    </section>
  );
}

import { afterEach, describe, expect, it, vi } from "vitest";
import { iniciarCadastroFacebook, prepararFacebook, type JanelaFacebook, type SdkFacebook } from "@/lib/whatsapp/cadastro-facebook";

const origem = "https://www.facebook.com";
const conta = { waba_id: "123456789012345", phone_number_id: "987654321098765" };
const code = "codigo-emitido-pela-meta";

function navegador() {
  const janela = new EventTarget() as unknown as JanelaFacebook;
  let retorno: Parameters<SdkFacebook["login"]>[0] | undefined;
  const fb = { init: vi.fn<SdkFacebook["init"]>(), login: vi.fn<SdkFacebook["login"]>(receber => { retorno = receber; }) };
  const script = { remove: vi.fn(), onload: null, onerror: null } as unknown as HTMLScriptElement;
  const documento = { createElement: vi.fn(() => script), body: { appendChild: vi.fn() } } as unknown as Document;
  const postar = (event: string, dados: unknown, host = origem, objeto = false) => {
    const mensagem = { type: "WA_EMBEDDED_SIGNUP", event, data: dados };
    janela.dispatchEvent(new MessageEvent("message", { origin: host, data: objeto ? mensagem : JSON.stringify(mensagem) }));
  };
  const autorizar = () => retorno?.({ authResponse: { code } });
  return { janela, fb, script, documento, postar, autorizar };
}

afterEach(() => vi.useRealTimers());

describe("cadastro incorporado da Meta", () => {
  it("prepara o SDK numa única carga e usa o evento load se o callback do SDK faltar", async () => {
    const { janela, fb, script, documento } = navegador();
    const a = prepararFacebook("12345", "v23.0", janela, documento);
    const b = prepararFacebook("12345", "v23.0", janela, documento);
    janela.FB = fb;
    script.onload?.call(script, new Event("load"));
    expect(await a).toBe(fb);
    expect(await b).toBe(fb);
    expect(documento.body.appendChild).toHaveBeenCalledOnce();
    expect(fb.init).toHaveBeenCalledOnce();
  });

  it("encerra uma carga de SDK sem resposta e permite carregar outra vez", async () => {
    vi.useFakeTimers();
    const { janela, fb, script, documento } = navegador();
    const primeira = prepararFacebook("12345", "v23.0", janela, documento);
    const falha = expect(primeira).rejects.toThrow(/carregar o Facebook/i);
    await vi.advanceTimersByTimeAsync(15000);
    await falha;
    expect(script.remove).toHaveBeenCalledOnce();

    const segunda = prepararFacebook("12345", "v23.0", janela, documento);
    janela.FB = fb;
    janela.fbAsyncInit?.();
    expect(await segunda).toBe(fb);
    expect(documento.body.appendChild).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])("chama o login no clique e aceita código e FINISH em ambas as ordens (%s)", async codigoPrimeiro => {
    const { janela, fb, postar, autorizar } = navegador();
    const cadastro = iniciarCadastroFacebook(fb, "45678", new AbortController().signal, janela);
    expect(fb.login).toHaveBeenCalledOnce();
    expect(fb.login.mock.calls[0]?.[1]).toMatchObject({ config_id: "45678", response_type: "code" });

    if (codigoPrimeiro) autorizar();
    postar("FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", conta, origem, codigoPrimeiro);
    if (!codigoPrimeiro) autorizar();
    expect(await cadastro).toEqual({ code, wabaId: conta.waba_id, phoneNumberId: conta.phone_number_id });
  });

  it("encerra a espera por conta quando já recebeu o código da Meta", async () => {
    vi.useFakeTimers();
    const { janela, fb, postar, autorizar } = navegador();
    const cadastro = iniciarCadastroFacebook(fb, "45678", new AbortController().signal, janela);
    const falha = expect(cadastro).rejects.toThrow(/dados da conta/i);
    autorizar();
    postar("FINISH", conta, "https://site-falso-facebook.com");
    postar("FINISH", { ...conta, waba_id: "inválido" });
    await vi.advanceTimersByTimeAsync(20000);
    await falha;
  });

  it("encerra um pop-up sem retorno e permite nova tentativa", async () => {
    vi.useFakeTimers();
    const { janela, fb, postar, autorizar } = navegador();
    const primeiro = iniciarCadastroFacebook(fb, "45678", new AbortController().signal, janela);
    const expirou = expect(primeiro).rejects.toThrow(/janela do Facebook/i);
    await vi.advanceTimersByTimeAsync(310000);
    await expirou;

    const segundo = iniciarCadastroFacebook(fb, "45678", new AbortController().signal, janela);
    fb.login.mock.calls[0]?.[0]({ authResponse: { code: "de-uma-tentativa-expirada" } });
    postar("FINISH", conta);
    autorizar();
    expect(await segundo).toMatchObject({ code });
  });

  it("limpa a tentativa ao cancelar manualmente e ignora callbacks posteriores", async () => {
    const { janela, fb, postar, autorizar } = navegador();
    const limpar = new AbortController();
    const cadastro = iniciarCadastroFacebook(fb, "45678", limpar.signal, janela);
    limpar.abort();
    postar("FINISH", conta);
    autorizar();
    await expect(cadastro).rejects.toMatchObject({ name: "AbortError" });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({ transacao: vi.fn(), gravar: vi.fn(), atualizar: vi.fn(), auditar: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { $transaction: banco.transacao, whatsAppOficial: { update: banco.atualizar } } }));
vi.mock("@/lib/auditoria", () => ({ auditar: banco.auditar }));
import { conectarOficial } from "@/lib/whatsapp/oficial";

const numero = { id: "111222333", status: "CONNECTED", is_on_biz_app: false, display_phone_number: "+55 47 8872-6457" };
const p = { code: "autorizacao-do-teste", wabaId: "444555666", phoneNumberId: numero.id };

beforeEach(() => {
  vi.clearAllMocks();
  banco.transacao.mockImplementation((acao) => acao({ whatsAppOficial: { upsert: banco.gravar } }));
  for (const [chave, valor] of Object.entries({
    AMBIENTE: "producao", SESSION_SECRET: "chave-sintetica-com-mais-de-32-caracteres",
    WHATSAPP_APP_ID: "123456789", WHATSAPP_APP_SECRET: "segredo-coexistencia-fixture",
    WHATSAPP_DIRECT_ATENDIMENTO: "true", WHATSAPP_DIRECT_APP_SECRET: "segredo-direct-fixture",
    WHATSAPP_DIRECT_VERIFY_TOKEN: "desafio-fixture", WHATSAPP_DIRECT_TOKEN: "token-direct-fixture",
    WHATSAPP_DIRECT_PHONE_ID: numero.id, WHATSAPP_DIRECT_WABA_ID: p.wabaId,
  })) vi.stubEnv(chave, valor);
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function meta(tel: typeof numero) {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ access_token: "token-emitido-pela-meta" }))
    .mockResolvedValueOnce(Response.json(tel)).mockImplementation(async () => Response.json({ success: true }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("conectar número oficial do WhatsApp no painel", () => {
  it("reconhece a linha oficial do Leonel quando ela já está conectada sem o app no celular", async () => {
    const fetch = meta(numero);
    await expect(conectarOficial(p, "dono")).resolves.toEqual({ numero: "5547988726457", jaConectado: true, sincronizacaoErro: null });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(banco.transacao).not.toHaveBeenCalled();
  });

  it("exige a mesma conta da linha oficial e o status conectado", async () => {
    meta(numero);
    await expect(conectarOficial({ ...p, wabaId: "outra-conta" }, "dono")).rejects.toThrow(/conta selecionada/);
    meta({ ...numero, status: "DISCONNECTED" });
    await expect(conectarOficial(p, "dono")).rejects.toThrow(/não confirmou/);
    expect(banco.transacao).not.toHaveBeenCalled();
  });

  it("recusa um número diferente que não esteja no WhatsApp Business do celular", async () => {
    meta({ ...numero, id: "222333444" });
    await expect(conectarOficial({ ...p, phoneNumberId: "222333444" }, "dono")).rejects.toThrow(/exige um número em uso no app/);
    expect(banco.transacao).not.toHaveBeenCalled();
  });

  it("mantém inscrição e sincronização para outro número que esteja no WhatsApp Business", async () => {
    const fetch = meta({ ...numero, id: "222333444", is_on_biz_app: true });
    const r = await conectarOficial({ ...p, phoneNumberId: "222333444" }, "dono");
    expect(r).toMatchObject({ jaConectado: false, sincronizacaoErro: null });
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(banco.gravar).toHaveBeenCalledOnce();
    expect(banco.atualizar).toHaveBeenCalledOnce();
    expect(banco.auditar).toHaveBeenCalledOnce();
  });
});

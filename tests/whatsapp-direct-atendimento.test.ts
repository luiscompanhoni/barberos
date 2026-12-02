import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  receber: vi.fn().mockResolvedValue(undefined),
  status: vi.fn().mockResolvedValue(undefined),
  evolution: vi.fn().mockResolvedValue({ wamid: "evolution-fixture" }),
  depois: vi.fn(),
}));
vi.mock("next/server", () => ({ after: m.depois }));
vi.mock("@/lib/bot/processar", () => ({ receberMensagem: m.receber }));
vi.mock("@/lib/whatsapp/status", () => ({ registrarStatus: m.status }));
vi.mock("@/lib/whatsapp/evolution", () => ({ enviarTextoEvolution: m.evolution }));
vi.mock("@/lib/whatsapp/piloto", () => ({ reservarEnvioPiloto: vi.fn() }));
import { GET, POST } from "@/app/api/whatsapp/direct/route";
import { enviarCodigoAcesso, enviarTexto } from "@/lib/whatsapp/canal";
import { estadoWhatsAppDirect } from "@/lib/whatsapp/direct";

const url = "https://exemplo.com/api/whatsapp/direct";
const telefone = "5547999990020";
const timestamp = Math.floor(Date.now() / 1000);
const payload = { object: "whatsapp_business_account", entry: [
  { id: "111", changes: [
    { field: "messages", value: { metadata: { phone_number_id: "222" }, messages: [
      { id: "wamid.permitido", from: telefone, type: "text", text: { body: "oi" }, timestamp: String(timestamp) },
    ] } },
    { field: "messages", value: { metadata: { phone_number_id: "333" }, messages: [
      { id: "wamid.telefone-errado", from: telefone, type: "text", text: { body: "oi" }, timestamp: String(timestamp) },
    ] } },
  ] },
  { id: "444", changes: [{ field: "messages", value: {
    metadata: { phone_number_id: "222" }, statuses: [{ status: "delivered", id: "wamid.conta-errada" }],
  } }] },
] };

function webhook(segredo = "segredo-direct-fixture") {
  const body = JSON.stringify(payload);
  const assinatura = "sha256=" + createHmac("sha256", segredo).update(body).digest("hex");
  return new Request(url, { method: "POST", body, headers: { "x-hub-signature-256": assinatura } });
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const [chave, valor] of Object.entries({
    AMBIENTE: "producao", WHATSAPP_PROVIDER: "evolution", WHATSAPP_ENVIOS_BLOQUEADOS: "false",
    WHATSAPP_SOMENTE_ATENDIMENTO: "true", WHATSAPP_APP_SECRET: "segredo-legado-fixture",
    WHATSAPP_DIRECT_ATENDIMENTO: "true", WHATSAPP_DIRECT_APP_SECRET: "segredo-direct-fixture",
    WHATSAPP_DIRECT_VERIFY_TOKEN: "desafio-fixture", WHATSAPP_DIRECT_TOKEN: "token-direct-fixture",
    WHATSAPP_DIRECT_WABA_ID: "111", WHATSAPP_DIRECT_PHONE_ID: "222",
  })) vi.stubEnv(chave, valor);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("atendimento oficial pelo número Direct", () => {
  it("valida a verificação da Meta com o token da linha", async () => {
    const desafio = (token: string) => new Request(url + "?hub.mode=subscribe&hub.challenge=715&hub.verify_token=" + token);
    expect(await GET(desafio("desafio-fixture")).text()).toBe("715");
    expect(GET(desafio("errado")).status).toBe(403);
  });

  it("rejeita a assinatura do app antigo e limita os eventos ao número e à conta cadastrados", async () => {
    expect((await POST(webhook("segredo-legado-fixture"))).status).toBe(401);
    expect(m.depois).not.toHaveBeenCalled();
    expect((await POST(webhook())).status).toBe(200);
    await m.depois.mock.calls[0][0]();
    expect(m.receber).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      telefone, wamid: "wamid.permitido", timestampCloud: timestamp * 1000, whatsappDirect: true,
    }));
    expect(m.status).toHaveBeenCalledWith([]);
  });

  it("faz a resposta da Cloud pelo phone ID próprio e mantém login e atendimento antigo na Evolution", async () => {
    const fetch = vi.fn(async () => Response.json({ messages: [{ id: "wamid.direct" }] }));
    vi.stubGlobal("fetch", fetch);
    await expect(enviarTexto(telefone, "resposta oficial", 0, "ATENDIMENTO", false, true)).resolves.toEqual({ wamid: "wamid.direct" });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/graph\.facebook\.com\/v\d+\.\d+\/222\/messages$/), expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer token-direct-fixture" }),
      body: expect.stringContaining("resposta oficial"),
    }));
    await enviarTexto(telefone, "resposta no 3536", 0, "ATENDIMENTO");
    await enviarCodigoAcesso(telefone, "123456");
    expect(m.evolution).toHaveBeenNthCalledWith(1, telefone, "resposta no 3536", 0);
    expect(m.evolution).toHaveBeenNthCalledWith(2, telefone, expect.stringContaining("123456"), 0);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uma falha do 6457 não transfere envios para a Evolution", async () => {
    vi.stubEnv("WHATSAPP_DIRECT_ATENDIMENTO", "false");
    expect((await POST(webhook())).status).toBe(404);
    await expect(enviarTexto(telefone, "resposta oficial", 0, "ATENDIMENTO", false, true)).rejects.toThrow();
    expect(m.evolution).not.toHaveBeenCalled();
  });

  it("mostra a linha oficial com o número no formato canônico, separado do canal Evolution", async () => {
    const fetch = vi.fn(async () => Response.json({ status: "CONNECTED", display_phone_number: "+55 47 8872-6457" }));
    vi.stubGlobal("fetch", fetch);
    await expect(estadoWhatsAppDirect()).resolves.toEqual({ estado: "conectado", numero: "5547988726457" });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/graph\.facebook\.com\/v\d+\.\d+\/222\?fields=status,display_phone_number$/), expect.objectContaining({
      headers: { Authorization: "Bearer token-direct-fixture" }, signal: expect.any(AbortSignal),
    }));
    expect(m.evolution).not.toHaveBeenCalled();
  });

  it("distingue falha de consulta ao status de uma linha desconectada", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(Response.json({ status: "DISCONNECTED" }));
    vi.stubGlobal("fetch", fetch);
    await expect(estadoWhatsAppDirect()).resolves.toEqual({ estado: "indisponivel", numero: null });
    await expect(estadoWhatsAppDirect()).resolves.toEqual({ estado: "desconectado", numero: null });
  });
});

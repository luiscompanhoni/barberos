import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ conversa: vi.fn(), criar: vi.fn(), texto: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: { conversa: { findUniqueOrThrow: m.conversa }, mensagem: { create: m.criar } },
}));
vi.mock("@/lib/eventos", () => ({ publicar: vi.fn() }));
vi.mock("@/lib/whatsapp/canal", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/whatsapp/canal")>(), enviarTexto: m.texto,
}));
import { enviarNaConversa } from "@/lib/whatsapp/conversas";

const telefone = "5547999990020";
const conversa = { telefone, waId: telefone, ultimaEntradaEm: new Date(), whatsappDirect: true };
beforeEach(() => {
  vi.clearAllMocks();
  m.conversa.mockResolvedValue(conversa);
  m.criar.mockResolvedValue({ id: "mensagem" });
  m.texto.mockResolvedValue({ wamid: "wamid.fixture" });
});

describe("continuidade do atendimento pelos dois números", () => {
  it("mantém a resposta da equipe na linha oficial mais recente", async () => {
    await expect(enviarNaConversa("conversa", "Posso te ajudar?", "EQUIPE")).resolves.toMatchObject({ ok: true });
    expect(m.texto).toHaveBeenCalledExactlyOnceWith(telefone, "Posso te ajudar?", undefined, "ATENDIMENTO", false, true);
  });

  it("roteia a resposta do bot pela entrada que abriu o turno", async () => {
    const respostaDirect = { waId: telefone, timestamp: +conversa.ultimaEntradaEm };
    await enviarNaConversa("conversa", "Opa!", "BOT", { respostaAtendimento: true, respostaDirect });
    expect(m.texto).toHaveBeenCalledWith(telefone, "Opa!", undefined, "ATENDIMENTO", false, true);
    await enviarNaConversa("conversa", "Opa!", "BOT", { respostaAtendimento: true });
    expect(m.texto).toHaveBeenLastCalledWith(telefone, "Opa!", undefined, "ATENDIMENTO");
  });

  it("responde pelo 3536 se foi a linha da última entrada", async () => {
    m.conversa.mockResolvedValue({ ...conversa, whatsappDirect: false });
    await enviarNaConversa("conversa", "Opa!", "EQUIPE");
    expect(m.texto).toHaveBeenCalledExactlyOnceWith(telefone, "Opa!", undefined, "ATENDIMENTO");
  });

  it("recusa a tentativa oficial se o turno foi substituído ou a janela fechou", async () => {
    const respostaDirect = { waId: telefone, timestamp: +conversa.ultimaEntradaEm - 1000 };
    await expect(enviarNaConversa("conversa", "Opa!", "BOT", { respostaAtendimento: true, respostaDirect })).resolves.toMatchObject({ ok: false });
    m.conversa.mockResolvedValue({ ...conversa, ultimaEntradaEm: new Date(Date.now() - 25 * 3_600_000) });
    await expect(enviarNaConversa("conversa", "Opa!", "EQUIPE")).resolves.toMatchObject({ ok: false });
    expect(m.texto).not.toHaveBeenCalled();
  });
});

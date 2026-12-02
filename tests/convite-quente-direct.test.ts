import type { Conversa } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  consultarJornada: vi.fn(), auditoria: vi.fn(), ultimaMensagem: vi.fn(), reservar: vi.fn(),
  atualizarJornada: vi.fn(), registrarLink: vi.fn(), lerSaida: vi.fn(), canal: vi.fn(), enviar: vi.fn(),
}));
vi.mock("@/lib/db", () => {
  const operacoes = {
    conversa: { updateMany: m.reservar },
    auditoria: { findFirst: m.auditoria },
    mensagem: { findFirst: m.ultimaMensagem },
    jornadaConviteApp: {
      findUnique: m.consultarJornada, findUniqueOrThrow: async () => ({ retomadas: 0 }),
      update: m.atualizarJornada, updateMany: m.registrarLink,
    },
    $queryRaw: m.lerSaida,
  };
  return { db: { ...operacoes, $transaction: (fn: (tx: typeof operacoes) => unknown) => fn(operacoes) } };
});
vi.mock("@/lib/convites/canal", () => ({ canalConviteAtivo: m.canal }));
vi.mock("@/lib/whatsapp/conversas", () => ({
  comPreferenciaDaConversa: (_id: string, fn: () => unknown) => fn(),
  enviarNaConversa: m.enviar,
}));

import { ACAO_ABERTURA_QUENTE_META, conviteQuentePendente, responderConviteQuente } from "@/lib/convites/aceite-quente";
import { destinoDaJornada } from "@/lib/convites/link";

const agora = new Date();
const aberturaEm = new Date(+agora - 60_000);
const telefone = "5547999990021";
const token = `appq2_${"a".repeat(32)}`;
const conversa = {
  id: "conversa", clienteId: "cliente", conviteApp: "AGUARDANDO", recusaAutomaticas: false,
  telefone, waId: telefone, ultimaEntradaEm: agora, whatsappDirect: true,
} as Conversa;
const entradaDirect = { waId: telefone, timestamp: +agora };
const abertura = { id: "abertura", autor: "BOT", texto: "Posso te mandar o link por aqui?", criadoEm: aberturaEm };

beforeEach(() => {
  vi.resetAllMocks();
  m.consultarJornada.mockResolvedValue({
    clienteId: "cliente", aberturaId: "abertura", token, inicioEm: aberturaEm,
    abertura: { criadoEm: aberturaEm, erro: null, wamid: "wamid.abertura" },
  });
  m.auditoria.mockResolvedValue({ id: "registro" });
  m.ultimaMensagem.mockResolvedValue(abertura);
  m.reservar.mockResolvedValue({ count: 1 });
  m.enviar.mockResolvedValue({ ok: true, wamid: "wamid.link", mensagemId: "link" });
  m.lerSaida.mockResolvedValue([{ criadoEm: agora, lidaEm: null }]);
  m.canal.mockResolvedValue(false);
});

async function responder(texto: string, direct = entradaDirect) {
  const jornada = await conviteQuentePendente(conversa);
  expect(jornada).not.toBeNull();
  return responderConviteQuente(conversa, jornada!, texto, async () => true, false, {
    entradaCloud: true, respostaDirect: direct,
  });
}

describe("resposta ao convite quente pelo WhatsApp oficial", () => {
  it("envia só o link pelo número oficial após o pedido direto", async () => {
    await expect(responder("Pode mandar!")).resolves.toBe(true);
    expect(m.auditoria).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: { acao: ACAO_ABERTURA_QUENTE_META, entidade: "mensagem", entidadeId: "abertura" },
    }));
    expect(m.canal).not.toHaveBeenCalled();
    expect(m.enviar).toHaveBeenCalledExactlyOnceWith("conversa", destinoDaJornada(token), "BOT", expect.objectContaining({
      respostaAtendimento: true, respostaDirect: entradaDirect, pararSeHumano: true,
    }));
    expect(m.registrarLink).toHaveBeenCalledWith(expect.objectContaining({ data: { linkId: "link", proximaEm: null } }));
  });

  it.each(["Oi", "Sim", "Pode confirmar o horário?"])("mantém o atendimento de %s sem enviar o link", async texto => {
    await expect(responder(texto)).resolves.toBe(false);
    expect(m.enviar).not.toHaveBeenCalled();
  });

  it("exige a abertura oficial como última saída para interpretar um pedido curto", async () => {
    m.ultimaMensagem.mockResolvedValue({ ...abertura, id: "outro-assunto", criadoEm: new Date(+agora - 1000) });
    await expect(responder("Pode mandar!")).resolves.toBe(false);
    expect(m.enviar).not.toHaveBeenCalled();
    await expect(responder("Manda o link do app")).resolves.toBe(true);
  });

  it("mantém o bloqueio da campanha com abertura sem registro", async () => {
    m.auditoria.mockResolvedValue(null);
    await expect(responder("Pode mandar")).resolves.toBe(false);
    expect(m.canal).toHaveBeenCalledExactlyOnceWith(false);
    expect(m.enviar).not.toHaveBeenCalled();
  });

  it("valida número, momento, canal e preferência antes de enviar", async () => {
    await expect(responder("Pode mandar", { ...entradaDirect, waId: "5547999990088" })).resolves.toBe(false);
    await expect(responder("Pode mandar", { ...entradaDirect, timestamp: +agora - 2000 })).resolves.toBe(false);
    const jornada = await conviteQuentePendente(conversa);
    await expect(responderConviteQuente(conversa, jornada!, "Pode mandar", async () => true, false)).resolves.toBe(false);
    m.reservar.mockResolvedValue({ count: 0 });
    await expect(responder("Pode mandar")).resolves.toBe(false);
    expect(m.reservar).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: expect.objectContaining({ whatsappDirect: true, recusaAutomaticas: false, cliente: { aceitaMensagens: true, excluidoEm: null, telefone } }),
    }));
    expect(m.enviar).not.toHaveBeenCalled();
  });
});

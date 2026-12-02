import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { tx } = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn(),
    pilotoEntrevistaWhatsApp: { findUnique: vi.fn() },
    usuario: { findFirst: vi.fn() },
    campeonatoEnvio: { updateMany: vi.fn() },
    cliente: { findFirst: vi.fn() },
    conversa: { findFirst: vi.fn() },
  };
  return { tx };
});
vi.mock("@/lib/db", () => ({ db: { ...tx, $transaction: vi.fn(fn => fn(tx)) } }));

import { reservarEnvioPiloto } from "@/lib/whatsapp/piloto";

const telefone = "5547999984362";
const reserva = "reserva-do-lembrete";

describe("avisos internos do campeonato", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("CAMPEONATO_HABILITADO", "true");
    vi.stubEnv("CAMPEONATO_WHATSAPP_HABILITADO", "true");
    vi.stubEnv("WHATSAPP_SOMENTE_ATENDIMENTO", "true");
    vi.stubEnv("WHATSAPP_ENVIOS_BLOQUEADOS", "false");
    vi.stubEnv("WHATSAPP_ATENDIMENTO_TESTE_EQUIPE", "false");
    vi.stubEnv("BARBEROS_QUARENTENA_RESTAURACAO", "false");
    vi.stubEnv("WHATSAPP_PILOTO_ENTREVISTAS_HABILITADO", "true");
    tx.pilotoEntrevistaWhatsApp.findUnique.mockResolvedValue({ ativo: false });
    tx.usuario.findFirst.mockResolvedValue({ id: "barbeiro-1" });
    tx.campeonatoEnvio.updateMany.mockResolvedValue({ count: 1 });
    tx.cliente.findFirst.mockResolvedValue(null);
    tx.conversa.findFirst.mockResolvedValue(null);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("permite o envio reservado para integrante ativo e optante", async () => {
    await expect(reservarEnvioPiloto(telefone, "CAMPEONATO", reserva)).resolves.toBeUndefined();
    expect(tx.usuario.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ telefone, ativo: true, telefoneVerificadoEm: { not: null } }),
    }));
    expect(tx.campeonatoEnvio.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: reserva, usuarioId: "barbeiro-1", estado: "RESERVADO",
        campeonato: expect.objectContaining({
          participantes: { some: { usuarioId: "barbeiro-1", aceitaLembrete: true } },
        }),
      }),
      data: { estado: "ENVIANDO" },
    }));
  });

  it("bloqueia o caminho genérico e uma reserva de outro destino ou sem opt-in", async () => {
    await expect(reservarEnvioPiloto(telefone, "CAMPEONATO")).rejects.toThrow();
    tx.campeonatoEnvio.updateMany.mockResolvedValue({ count: 0 });
    await expect(reservarEnvioPiloto(telefone, "CAMPEONATO", reserva)).rejects.toThrow();
    await expect(reservarEnvioPiloto(telefone, "PADRAO")).rejects.toThrow();
  });

  it("respeita recusa e mantém o bloqueio durante o piloto ativo", async () => {
    tx.conversa.findFirst.mockResolvedValue({ id: "opt-out" });
    await expect(reservarEnvioPiloto(telefone, "CAMPEONATO", reserva)).rejects.toThrow();
    tx.conversa.findFirst.mockResolvedValue(null);
    tx.pilotoEntrevistaWhatsApp.findUnique.mockResolvedValue({ ativo: true });
    await expect(reservarEnvioPiloto(telefone, "CAMPEONATO", reserva)).rejects.toThrow();
  });

  it("respeita recusa no cadastro com número legado ou canônico", async () => {
    const legado = "554799984362";
    tx.cliente.findFirst.mockResolvedValue({ id: "cliente-recusou" });
    await expect(reservarEnvioPiloto(legado, "CAMPEONATO", reserva)).rejects.toThrow();
    expect(tx.cliente.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { telefone: { in: expect.arrayContaining([legado, telefone]) }, aceitaMensagens: false },
    }));
    expect(tx.campeonatoEnvio.updateMany).not.toHaveBeenCalled();
  });

  it("permite consumir a mesma reserva uma vez", async () => {
    tx.campeonatoEnvio.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(reservarEnvioPiloto(telefone, "CAMPEONATO", reserva)).resolves.toBeUndefined();
    await expect(reservarEnvioPiloto(telefone, "CAMPEONATO", reserva)).rejects.toThrow();
  });

  it.each([
    ["WHATSAPP_ENVIOS_BLOQUEADOS", "true"],
    ["BARBEROS_QUARENTENA_RESTAURACAO", "true"],
    ["CAMPEONATO_WHATSAPP_HABILITADO", "false"],
    ["WHATSAPP_ATENDIMENTO_TESTE_EQUIPE", "true"],
  ])("respeita %s", async (flag, value) => {
    vi.stubEnv(flag, value);
    await expect(reservarEnvioPiloto(telefone, "CAMPEONATO", reserva)).rejects.toThrow();
  });
});

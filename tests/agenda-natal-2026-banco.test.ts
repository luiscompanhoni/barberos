import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { criarAgendamento } from "@/lib/agenda/agendamentos";
import { horariosDisponiveis } from "@/lib/agenda/consultas";
import { grupoParaAntecipar } from "@/lib/agenda/antecipado-grupo";
import { diaSemana, instanteLocal } from "@/lib/agenda/tempo";

vi.mock("@/lib/notificacoes/novo-agendamento", () => ({ notificarNovoAgendamento: vi.fn() }));
const habilitado = process.env.TESTE_AGENDA_NATAL_LOCAL === "1";
if (habilitado) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port !== "55467" || url.pathname !== "/barberos_natal_teste") {
    throw new Error("Use o banco local descartável da agenda de Natal.");
  }
}

describe.skipIf(!habilitado)("reservas simultâneas da agenda de Natal", () => {
  afterAll(async () => { vi.useRealTimers(); await db.$disconnect(); });

  it("cota, confirma e preserva a cobertura do corte nos horários de fim de ano", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    const data = "2026-12-23";
    const fuso = "America/Sao_Paulo";
    const hora = (min: number) => new Date(instanteLocal(data, min, fuso));
    const corte = await db.servico.create({ data: { nome: "Corte de cabelo", duracaoMin: 40, precoCentavos: 6500 } });
    const barbeiro = await db.barbeiro.create({ data: {
      nome: "Ygor de teste", usuario: { create: { nome: "Gestor de teste", telefone: "gestor-natal", papel: "DONO" } },
      expediente: { create: { diaSemana: diaSemana(data), inicioMin: 540, fimMin: 1080 } },
      servicos: { create: { servicoId: corte.id, duracaoMin: 40, duracaoPlanoMin: 30 } },
    } });
    await db.configuracao.upsert({ where: { id: 1 },
      create: { id: 1, agendaNatalBarbeiroId: barbeiro.id, agendaNatalServicoId: corte.id },
      update: { agendaNatalBarbeiroId: barbeiro.id, agendaNatalServicoId: corte.id },
    });
    const plano = await db.plano.create({ data: { nome: "Plano teste Natal", precoCentavos: 10000, servicos: { create: { servicoId: corte.id } } } });
    const outro = await db.barbeiro.create({ data: {
      nome: "Outro barbeiro de teste", usuario: { create: { nome: "Outro barbeiro", telefone: "barbeiro-natal", papel: "BARBEIRO" } },
      expediente: { create: { diaSemana: diaSemana(data), inicioMin: 540, fimMin: 1080 } },
      servicos: { create: { servicoId: corte.id, duracaoMin: 40, duracaoPlanoMin: 30 } },
    } });
    const assinantes = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
      const cliente = await db.cliente.create({ data: { nome: "Cliente teste", telefone: `cliente-natal-${i}` } });
      const a = await db.assinatura.create({ data: { clienteId: cliente.id, planoId: plano.id, status: "ATIVA", origem: "SITE",
        formaPagamento: "PIX", precoCentavos: 10000, cicloInicio: new Date() } });
      return { clienteId: cliente.id, assinaturaId: a.id };
    }));
    const avulso = await db.cliente.create({ data: { nome: "Avulso teste", telefone: "avulso-natal" } });
    const reservar = (clienteId: string, min: number, precoEsperadoCentavos?: number, id = barbeiro.id) =>
      criarAgendamento({ cliente: { id: clienteId }, barbeiroId: id, servicoId: corte.id, inicio: hora(min),
        origem: "BOT", precoEsperadoCentavos }, null);
    const [disp] = await horariosDisponiveis({ data, barbeiroId: barbeiro.id, servicoId: corte.id, clienteId: assinantes[0].clienteId, paraCliente: false });
    expect(disp.especiaisPorHorario?.[hora(540).toISOString()]).toEqual({ precoCentavos: 0, peloPlano: true });
    expect(Object.values(disp.especiaisPorHorario ?? {})).toContainEqual({ precoCentavos: 6500, peloPlano: false });
    await expect(reservar(assinantes[0].clienteId, 540)).rejects.toMatchObject({ codigo: "preco_obrigatorio" });
    for (let i = 0; i < 6; i++) {
      const inicio = 540 + i * 30;
      expect(await reservar(assinantes[i].clienteId, inicio, 0)).toMatchObject({
        agendaEspecial: true, precoCentavos: 0, assinaturaId: assinantes[i].assinaturaId, fim: hora(inicio + 30),
      });
    }
    const pago = await reservar(assinantes[0].clienteId, 720, 6500, outro.id);
    expect(pago).toMatchObject({ assinaturaId: null, precoCentavos: 6500, agendaEspecial: true, fim: hora(760) });
    const paraPagar = await db.$transaction(tx => grupoParaAntecipar(tx, assinantes[0].clienteId, pago.id));
    expect(paraPagar.valorCentavos).toBe(6500);
    expect(await reservar(avulso.id, 840, 8000, outro.id))
      .toMatchObject({ assinaturaId: null, precoCentavos: 8000, agendaEspecial: true });
  });
});

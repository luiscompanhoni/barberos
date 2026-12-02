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

  it("cota e guarda o adicional, disputa a quinta vaga e permite avulso confirmado", async () => {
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
    const assinantes = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
      const cliente = await db.cliente.create({ data: { nome: "Cliente teste", telefone: `cliente-natal-${i}` } });
      const a = await db.assinatura.create({ data: { clienteId: cliente.id, planoId: plano.id, status: "ATIVA", origem: "SITE",
        formaPagamento: "PIX", precoCentavos: 10000, cicloInicio: new Date() } });
      return { clienteId: cliente.id, assinaturaId: a.id };
    }));
    const reservar = (i: number, min: number, precoEsperadoCentavos?: number, forcarAvulso?: boolean) =>
      criarAgendamento({ cliente: { id: assinantes[i].clienteId }, barbeiroId: barbeiro.id, servicoId: corte.id, inicio: hora(min),
        origem: "BOT", precoEsperadoCentavos, forcarAvulso }, null);
    const [disp] = await horariosDisponiveis({ data, barbeiroId: barbeiro.id, servicoId: corte.id, clienteId: assinantes[0].clienteId, paraCliente: false });
    expect(disp.especiaisPorHorario?.[hora(540).toISOString()]).toEqual({ precoCentavos: 2500, peloPlano: true });
    await expect(reservar(0, 540)).rejects.toMatchObject({ codigo: "preco_obrigatorio" });
    const primeiro = await reservar(0, 540, 2500);
    expect(primeiro).toMatchObject({ agendaEspecial: true, precoCentavos: 2500, assinaturaId: assinantes[0].assinaturaId, fim: hora(570) });
    const paraPagar = await db.$transaction(tx => grupoParaAntecipar(tx, assinantes[0].clienteId, primeiro.id));
    expect(paraPagar.valorCentavos).toBe(2500);
    for (let i = 1; i < 4; i++) await reservar(i, 540 + i * 40, 2500);

    const disputa = await Promise.allSettled([reservar(4, 780, 2500), reservar(5, 840, 2500)]);
    expect(disputa.filter(x => x.status === "fulfilled")).toHaveLength(1);
    const quemPerdeu = disputa.findIndex(x => x.status === "rejected");
    expect(disputa[quemPerdeu]).toMatchObject({ reason: { codigo: "regra_plano", detalhes: { precoAvulso: 8000 } } });
    expect(await reservar(4 + quemPerdeu, quemPerdeu === 0 ? 780 : 840, 8000, true))
      .toMatchObject({ assinaturaId: null, precoCentavos: 8000, agendaEspecial: true });
    expect(await db.agendamento.count({ where: { barbeiroId: barbeiro.id, assinaturaId: { not: null } } })).toBe(5);
  });
});

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { abrirComanda, fecharComanda } from "@/lib/comandas/servico";
import { PATCH } from "@/app/api/agendamentos/[id]/route";
import { instanteLocal } from "@/lib/agenda/tempo";
import type { Sessao } from "@/lib/auth/sessao";

const sessao = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/sessao", async original => ({ ...await original<typeof import("@/lib/auth/sessao")>(), exigirSessao: sessao }));
vi.mock("@/lib/whatsapp/avisos", () => ({ avisarMudanca: vi.fn() }));
vi.mock("@/lib/eventos", () => ({ publicar: vi.fn() }));
const habilitado = process.env.TESTE_EDICAO_AGENDA_LOCAL === "1";
if (habilitado) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port !== "55468" || url.pathname !== "/barberos_edicao_teste") {
    throw new Error("Use apenas o PostgreSQL descartável da edição de agenda.");
  }
}

describe.skipIf(!habilitado)("Salvar ajustes pela recepção", () => {
  afterAll(() => db.$disconnect());

  async function preparar() {
    const chave = randomUUID();
    const usuario = await db.usuario.create({ data: { nome: "Recepção teste", telefone: `r-${chave}`, papel: "RECEPCAO" } });
    const ator = { usuarioId: usuario.id, nome: usuario.nome, papel: "RECEPCAO", barbeiroId: null, clienteId: null } satisfies Sessao;
    sessao.mockResolvedValue(ator);
    const corte = await db.servico.create({ data: { nome: "Corte teste", duracaoMin: 40, precoCentavos: 6500 } });
    const barber = await db.barbeiro.create({ data: { nome: "Ygor teste",
      usuario: { create: { nome: "Gestor teste", telefone: `b-${chave}`, papel: "DONO" } },
      expediente: { create: [3, 4].map(diaSemana => ({ diaSemana, inicioMin: 540, fimMin: 1080 })) },
      servicos: { create: { servicoId: corte.id, duracaoMin: 40, duracaoPlanoMin: 30 } },
    } });
    await db.configuracao.upsert({ where: { id: 1 }, create: { id: 1, agendaNatalBarbeiroId: barber.id, agendaNatalServicoId: corte.id },
      update: { agendaNatalBarbeiroId: barber.id, agendaNatalServicoId: corte.id } });
    const cliente = async (sufixo: string) => db.cliente.create({ data: { nome: sufixo, telefone: `${sufixo}-${chave}` } });
    const antiga = await cliente("Antiga");
    const outra = await cliente("Nova");
    const hora = (min: number) => new Date(instanteLocal("2026-12-24", min));
    const reserva = await db.agendamento.create({ data: {
      clienteId: antiga.id, servicoId: corte.id, barbeiroId: barber.id, origem: "RECEPCAO", precoCentavos: 6500,
      inicio: hora(540), fim: hora(580),
    } });
    const editar = (body: object) => PATCH(new Request(`http://localhost/api/agendamentos/${reserva.id}`, {
      method: "PATCH", body: JSON.stringify(body),
    }), { params: Promise.resolve({ id: reserva.id }) });
    return { reserva, editar, antiga, outra, hora, usuario, ator, barber };
  }

  it("muda o horário do corte antigo do dia 24, conserva o combinado e usa a mesma reserva", async () => {
    const f = await preparar();
    const resposta = await f.editar({ inicio: f.hora(600).toISOString(), fim: f.hora(640).toISOString() });
    expect({ status: resposta.status, corpo: await resposta.json() }).toMatchObject({ status: 200, corpo: { id: f.reserva.id, precoCentavos: 6500 } });
    expect(await db.agendamento.findUnique({ where: { id: f.reserva.id } })).toMatchObject({ inicio: f.hora(600), clienteId: f.antiga.id });
  });

  it("troca o cliente do horário e registra a troca sem duplicar a reserva", async () => {
    const f = await preparar();
    const resposta = await f.editar({ clienteId: f.outra.id });
    expect({ status: resposta.status, corpo: await resposta.json() }).toMatchObject({ status: 200, corpo: { id: f.reserva.id, clienteId: f.outra.id } });
    expect(await db.agendamento.findUnique({ where: { id: f.reserva.id } })).toMatchObject({ clienteId: f.outra.id, precoCentavos: 8000, agendaEspecial: true });
    expect(await db.auditoria.findFirst({ where: { entidadeId: f.reserva.id, acao: "alterar" } })).toMatchObject({
      usuarioId: f.usuario.id, dados: { de: { clienteId: f.antiga.id }, para: { clienteId: f.outra.id } },
    });
  });
  it("muda data e horário com pagamento online preservado e barra a troca do pagador", async () => {
    const f = await preparar();
    const pg = await db.pagamentoAntecipado.create({ data: {
      agendamentoId: f.reserva.id, clienteId: f.antiga.id, valorCentavos: 6500, forma: "PIX", status: "PAGO",
    } });
    const novaData = new Date(instanteLocal("2026-12-23", 600));
    const resposta = await f.editar({ inicio: novaData.toISOString() });
    expect({ status: resposta.status, corpo: await resposta.json() }).toMatchObject({ status: 200, corpo: { id: f.reserva.id, inicio: novaData.toISOString(), precoCentavos: 6500 } });
    const troca = await f.editar({ clienteId: f.outra.id });
    expect({ status: troca.status, corpo: await troca.json() }).toMatchObject({ status: 409, corpo: { codigo: "titular_vinculado" } });
    expect(await db.pagamentoAntecipado.findUnique({ where: { id: pg.id } })).toMatchObject({ clienteId: f.antiga.id, status: "PAGO", agendamentoId: f.reserva.id });
  });

  it("atualiza o cliente e o valor na comanda aberta e ainda sem cobrança", async () => {
    const f = await preparar();
    const c = await abrirComanda(f.ator, { agendamentoId: f.reserva.id });
    const resposta = await f.editar({ clienteId: f.outra.id, inicio: f.hora(600).toISOString() });
    expect({ status: resposta.status, corpo: await resposta.json() }).toMatchObject({
      status: 200, corpo: { id: f.reserva.id, inicio: f.hora(600).toISOString(), clienteId: f.outra.id },
    });
    expect(await db.comanda.findUnique({ where: { id: c.id }, include: { itens: true } })).toMatchObject({
      clienteId: f.outra.id, itens: [{ agendamentoId: f.reserva.id, precoUnitCentavos: 8000 }],
    });
  });

  it("corrige o cliente depois do pagamento no caixa, preservando o valor histórico e o pagamento", async () => {
    const f = await preparar();
    const c = await abrirComanda(f.ator, { agendamentoId: f.reserva.id });
    const pg = await db.pagamentoComanda.create({ data: {
      comandaId: c.id, forma: "PIX", valorCentavos: 6500, status: "PAGO", pagoEm: new Date(),
    } });
    const mudarHora = await f.editar({ inicio: f.hora(600).toISOString() });
    expect({ status: mudarHora.status, corpo: await mudarHora.json() }).toMatchObject({ status: 200, corpo: { id: f.reserva.id, precoCentavos: 6500 } });
    const troca = await f.editar({ clienteId: f.outra.id });
    expect({ status: troca.status, corpo: await troca.json() }).toMatchObject({
      status: 200, corpo: { id: f.reserva.id, clienteId: f.outra.id, precoCentavos: 6500 },
    });
    expect(await db.comanda.findUnique({ where: { id: c.id }, include: { pagamentos: true, itens: true } })).toMatchObject({
      clienteId: f.outra.id, status: "ABERTA", pagamentos: [pg], itens: [{ agendamentoId: f.reserva.id, precoUnitCentavos: 6500 }],
    });
  });

  it("corrige uma reserva concluída e comanda fechada com troco, produto e cashback", async () => {
    const f = await preparar();
    await db.configuracao.update({ where: { id: 1 }, data: { cashbackAtivo: true, cashbackPct: 10 } });
    await db.agendamento.update({ where: { id: f.reserva.id }, data: { status: "CONCLUIDO" } });
    const c = await abrirComanda(f.ator, { agendamentoId: f.reserva.id });
    await db.itemComanda.create({ data: { comandaId: c.id, descricao: "Produto balcão", quantidade: 1, precoUnitCentavos: 1000 } });
    const pg = await db.pagamentoComanda.create({ data: { comandaId: c.id, forma: "DINHEIRO", valorCentavos: 8000, status: "PAGO", pagoEm: new Date() } });
    expect(await fecharComanda(f.ator, c.id)).toMatchObject({ troco: 500, cashbackCentavos: 750 });
    const original = await db.comanda.findUniqueOrThrow({ where: { id: c.id }, include: { itens: { orderBy: { id: "asc" } } } });
    const troca = await f.editar({ clienteId: f.outra.id, motivo: "Cliente lançado errado" });
    expect({ status: troca.status, corpo: await troca.json() }).toMatchObject({
      status: 200, corpo: { id: f.reserva.id, clienteId: f.outra.id, precoCentavos: 6500, status: "CONCLUIDO" },
    });
    expect(await db.comanda.findUnique({ where: { id: c.id }, include: { itens: { orderBy: { id: "asc" } }, pagamentos: true } }))
      .toEqual({ ...original, clienteId: f.outra.id, pagamentos: [pg] });
    expect(await db.beneficio.findFirst({ where: { comandaOrigemId: c.id } })).toMatchObject({ clienteId: f.outra.id, valorCentavos: 750 });
    expect((await f.editar({ clienteId: f.outra.id })).status).toBe(200);
    expect(await db.auditoria.count({ where: { entidadeId: c.id, acao: "corrigir_cliente" } })).toBe(1);
    expect(await db.auditoria.findFirst({ where: { entidadeId: c.id, acao: "corrigir_cliente" } })).toMatchObject({
      usuarioId: f.usuario.id, dados: { de: { clienteId: f.antiga.id }, para: { clienteId: f.outra.id }, motivo: "Cliente lançado errado" },
    });
  });

  it("conserva o pagador de um Pix online que já foi baixado na comanda", async () => {
    const f = await preparar();
    const ant = await db.pagamentoAntecipado.create({ data: {
      agendamentoId: f.reserva.id, clienteId: f.antiga.id, valorCentavos: 6500, forma: "PIX", status: "PAGO",
      gatewayId: `simulado-${randomUUID()}`, pagoEm: new Date(),
    } });
    const c = await abrirComanda(f.ator, { agendamentoId: f.reserva.id });
    const antes = await db.pagamentoComanda.findUniqueOrThrow({ where: { antecipadoId: ant.id } });
    expect((await f.editar({ clienteId: f.outra.id })).status).toBe(200);
    expect(await db.comanda.findUnique({ where: { id: c.id } })).toMatchObject({ clienteId: f.outra.id });
    expect(await db.pagamentoAntecipado.findUnique({ where: { id: ant.id } })).toEqual(ant);
    expect(await db.pagamentoComanda.findUnique({ where: { id: antes.id } })).toEqual(antes);
  });

  it("corrige um adicional de Natal já pago usando o plano do cliente certo", async () => {
    const f = await preparar();
    const plano = await db.plano.create({ data: { nome: "Plano do caixa", precoCentavos: 10000, servicos: { create: { servicoId: f.reserva.servicoId } } } });
    const assinar = (clienteId: string) => db.assinatura.create({ data: {
      clienteId, planoId: plano.id, status: "ATIVA", origem: "SITE", formaPagamento: "PIX", precoCentavos: 10000,
      cicloInicio: new Date("2026-12-01T12:00:00Z"),
    } });
    const antigo = await assinar(f.antiga.id);
    await db.agendamento.update({ where: { id: f.reserva.id }, data: { assinaturaId: antigo.id, precoCentavos: 2500, agendaEspecial: true } });
    const c = await abrirComanda(f.ator, { agendamentoId: f.reserva.id });
    const pg = await db.pagamentoComanda.create({ data: { comandaId: c.id, forma: "PIX", valorCentavos: 2500, status: "PAGO" } });
    const semCobertura = await f.editar({ clienteId: f.outra.id });
    expect({ status: semCobertura.status, corpo: await semCobertura.json() }).toMatchObject({ status: 409, corpo: { codigo: "plano_do_caixa" } });
    const novo = await assinar(f.outra.id);
    const troca = await f.editar({ clienteId: f.outra.id });
    expect({ status: troca.status, corpo: await troca.json() }).toMatchObject({
      status: 200, corpo: { clienteId: f.outra.id, assinaturaId: novo.id, precoCentavos: 2500 },
    });
    expect(await db.pagamentoComanda.findUnique({ where: { id: pg.id } })).toEqual(pg);
  });

  it("mantém o pagamento de uma comanda compartilhada quando a troca não identifica de quem são os outros serviços", async () => {
    const f = await preparar();
    const outraReserva = await db.agendamento.create({ data: {
      barbeiroId: f.barber.id, clienteId: f.antiga.id, servicoId: f.reserva.servicoId,
      inicio: f.hora(600), fim: f.hora(640), precoCentavos: 6500, origem: "RECEPCAO",
    } });
    const c = await abrirComanda(f.ator, { agendamentoId: f.reserva.id });
    expect((await abrirComanda(f.ator, { agendamentoId: outraReserva.id })).id).toBe(c.id);
    const pg = await db.pagamentoComanda.create({ data: { comandaId: c.id, forma: "CREDITO", valorCentavos: 13000, status: "PAGO" } });
    const troca = await f.editar({ clienteId: f.outra.id });
    expect({ status: troca.status, corpo: await troca.json() }).toMatchObject({ status: 409, corpo: { codigo: "comanda_compartilhada" } });
    expect(await db.agendamento.findUnique({ where: { id: f.reserva.id } })).toMatchObject({ clienteId: f.antiga.id });
    expect(await db.pagamentoComanda.findUnique({ where: { id: pg.id } })).toEqual(pg);
  });

  it("move juntos o corte e serviço adicional feitos na mesma reserva do site", async () => {
    const f = await preparar();
    const barba = await db.servico.create({ data: { nome: "Barba teste", duracaoMin: 20, precoCentavos: 2500 } });
    await db.barbeiroServico.create({ data: { barbeiroId: f.barber.id, servicoId: barba.id } });
    await db.agendamento.update({ where: { id: f.reserva.id }, data: { fim: f.hora(600), origem: "SITE" } });
    const extra = await db.agendamento.create({ data: {
      clienteId: f.antiga.id, barbeiroId: f.barber.id, servicoId: barba.id, adicionalDeId: f.reserva.id,
      inicio: f.hora(580), fim: f.hora(600), origem: "SITE", precoCentavos: 2500,
    } });
    const resposta = await f.editar({ inicio: f.hora(630).toISOString(), clienteId: f.outra.id });
    expect({ status: resposta.status, corpo: await resposta.json() }).toMatchObject({
      status: 200, corpo: { id: f.reserva.id, inicio: f.hora(630).toISOString(), fim: f.hora(690).toISOString(), clienteId: f.outra.id },
    });
    expect(await db.agendamento.findUnique({ where: { id: extra.id } })).toMatchObject({
      adicionalDeId: f.reserva.id, inicio: f.hora(670), fim: f.hora(690), clienteId: f.outra.id, precoCentavos: 2500,
    });
  });

  it("mantém a proteção contra outro atendimento no destino", async () => {
    const f = await preparar();
    await db.agendamento.create({ data: {
      clienteId: f.outra.id, barbeiroId: f.barber.id, servicoId: f.reserva.servicoId,
      origem: "RECEPCAO", inicio: f.hora(600), fim: f.hora(640), precoCentavos: 8000,
    } });
    const resposta = await f.editar({ inicio: f.hora(600).toISOString() });
    expect({ status: resposta.status, corpo: await resposta.json() }).toMatchObject({ status: 409, corpo: { codigo: "conflito_horario" } });
    expect(await db.agendamento.findUnique({ where: { id: f.reserva.id } })).toMatchObject({ inicio: f.hora(540), clienteId: f.antiga.id });
  });

});

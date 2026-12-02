import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { dataLocal, dataParaColuna } from "../src/lib/agenda/tempo";
import type { Sessao } from "../src/lib/auth/sessao";
import { apurarChecklist, registrarTarefaInaplicavel } from "../src/lib/campeonato/checklist";
import { apurarVendasPlanoCampeonato, registrarVendaPlanoCampeonato } from "../src/lib/campeonato/vendas";
import { avaliarItem } from "../src/lib/checklist/pontos";
import { db } from "../src/lib/db";

const url = new URL(process.env.DATABASE_URL ?? "");
if (url.hostname !== "127.0.0.1" || url.port !== "55677" || url.pathname !== "/barberos_apuracao_teste_20261126" || url.username !== "campeonato_apuracao") {
  throw new Error("Use o banco descartável barberos_apuracao_teste_20261126 em 127.0.0.1:55677.");
}
globalThis.fetch = async () => { throw new Error("A rede está desabilitada neste teste."); };

async function usuario(nome: string, papel: Sessao["papel"]): Promise<Sessao> {
  const u = await db.usuario.create({ data: { nome, papel, telefone: "teste-" + randomUUID() } });
  return { usuarioId: u.id, nome, papel, barbeiroId: null, clienteId: null };
}

async function executar() {
  const [dono, revisor, barbeiro] = await Promise.all([
    usuario("Dono", "DONO"), usuario("Revisora", "RECEPCAO"), usuario("Barbeiro", "BARBEIRO"),
  ]);
  const campeonato = await db.campeonato.create({ data: {
    id: randomUUID(), nome: "Ensaio isolado", inicio: new Date(Date.now() - 600_000), fim: new Date(Date.now() + 600_000),
    donoUsuarioId: dono.usuarioId, revisorUsuarioId: revisor.usuarioId, pisoViews: 20, publicadoEm: new Date(),
  } });
  const participantes = await Promise.all([dono, barbeiro].map(s => db.campeonatoParticipante.create({
    data: { campeonatoId: campeonato.id, usuarioId: s.usuarioId, nome: s.nome, dupla: 1 },
  })));
  const configuracao = await db.configuracao.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  const hoje = dataParaColuna(dataLocal(Date.now(), configuracao.fuso));
  const pessoa = await db.checklistPessoa.create({
    data: { nome: dono.nome, usuarioId: dono.usuarioId, telefone: "teste-" + randomUUID(), token: randomUUID(), funcao: "BARBEIRO" },
  });
  const [tarefaDono, tarefaInaplicavel] = await Promise.all(["Concluída", "Inaplicável"].map(titulo => db.checklistItem.create({
    data: { pessoaId: pessoa.id, data: hoje, titulo, feito: true, feitoEm: new Date() },
  })));
  const paraChecklist = participantes.map(p => ({ ...p, barbeiroId: null }));

  await avaliarItem(dono, tarefaDono.id, "VALIDADO");
  let checklist = await apurarChecklist(campeonato.inicio, campeonato.fim, paraChecklist, dono.usuarioId, revisor.usuarioId, { campeonatoId: campeonato.id, agora: new Date(Date.now() + 1000) });
  assert.equal(checklist.find(p => p.id === participantes[0].id)?.validadasNoPrazo, 0);

  await avaliarItem(revisor, tarefaDono.id, "VALIDADO");
  assert.equal((await registrarTarefaInaplicavel(revisor, campeonato, paraChecklist, dono.usuarioId, revisor.usuarioId, tarefaInaplicavel.id, "Tarefa cancelada")).registrado, true);
  checklist = await apurarChecklist(campeonato.inicio, campeonato.fim, paraChecklist, dono.usuarioId, revisor.usuarioId, { campeonatoId: campeonato.id, agora: new Date(Date.now() + 1000) });
  assert.equal(checklist[0].id, participantes[0].id);
  assert.equal(checklist[0].atribuidas, 1);
  assert.equal(checklist[0].validadasNoPrazo, 1);
  assert.equal(checklist[0].taxa, 1);

  const cliente = await db.cliente.create({ data: { nome: "Cliente fictício", telefone: "teste-" + randomUUID() } });
  const plano = await db.plano.create({ data: { nome: "Plano fictício", precoCentavos: 9900 } });
  const assinatura = await db.assinatura.create({ data: { clienteId: cliente.id, planoId: plano.id, formaPagamento: "CARTAO", precoCentavos: 9900, origem: "PAINEL" } });
  const venda = await registrarVendaPlanoCampeonato(barbeiro, campeonato, participantes[1], assinatura.id);
  await assert.rejects(registrarVendaPlanoCampeonato(dono, campeonato, participantes[0], assinatura.id), { status: 409 });
  assert.deepEqual(await registrarVendaPlanoCampeonato(barbeiro, campeonato, participantes[1], assinatura.id), venda);
  let vendas = await apurarVendasPlanoCampeonato(campeonato, participantes);
  assert.equal(vendas.find(p => p.id === participantes[1].id)?.aguardando, 1);

  const pagaEm = new Date(+venda.registradaEm + 5);
  const gatewayId = "charge_" + randomUUID();
  const cobranca = await db.cobranca.create({ data: {
    assinaturaId: assinatura.id, gatewayId, vencimento: hoje, status: "PAGA", pagaEm,
    valorCentavos: 9900, valorRecebidoConfirmadoCentavos: 9900, recebidoConfirmadoEm: pagaEm,
    provaRecebimento: {
      versao: 1, fonte: "pagarme", referencia: gatewayId, status: "paid", campoValor: "charge.paid_amount",
      campoData: "charge.paid_at", valorCentavos: 9900, em: pagaEm.toISOString(),
    },
  } });
  await db.assinatura.update({ where: { id: assinatura.id }, data: { status: "ATIVA", ativadaEm: pagaEm } });
  vendas = await apurarVendasPlanoCampeonato(campeonato, participantes, pagaEm);
  assert.equal(vendas[0].id, participantes[1].id);
  assert.equal(vendas[0].confirmadas, 1);
  assert.equal(vendas[0].valorConfirmadoCentavos, 9900);
  await db.cobranca.update({ where: { id: cobranca.id }, data: { status: "ESTORNADA" } });
  vendas = await apurarVendasPlanoCampeonato(campeonato, participantes, pagaEm);
  assert.equal(vendas.find(p => p.id === participantes[1].id)?.inaptas, 1);
  await db.campeonato.update({ where: { id: campeonato.id }, data: { encerradoEm: new Date() } });
  await assert.rejects(registrarTarefaInaplicavel(revisor, campeonato, paraChecklist, dono.usuarioId, revisor.usuarioId, tarefaDono.id, "Depois do fechamento"), { status: 409 });
  console.log("Checklist, autorização independente e apuração de venda confirmados no PostgreSQL.");
}

executar().catch(e => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => db.$disconnect());

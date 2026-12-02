import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { assegurarConvitePrimeiraVisita, conviteDoCliente } from "@/lib/avaliacoes/convites";
import { responderAvaliacao } from "@/lib/avaliacoes/respostas";
import { resumoPublicado } from "@/lib/avaliacoes/resumos";

async function main() {
  const banco = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(banco.hostname, "127.0.0.1");
  assert.equal(banco.pathname, "/barberos_campeonato_avaliacoes_test_v2");
  assert.equal(process.env.WHATSAPP_PROVIDER, "simulador");
  globalThis.fetch = async () => { throw new Error("Rede externa bloqueada no teste."); };
  const { processarConvitesVisita } = await import("@/lib/avaliacoes/visitas-automacao");
  const id = randomUUID();
  const agora = new Date("2026-12-01T16:00:00Z");
  const campanha = {
    id, inicio: new Date("2026-11-30T03:00:00Z"), publicadoEm: new Date("2026-11-30T13:00:00Z"), fim: new Date("2026-12-28T03:00:00Z"),
  };
  const barbeiro = await db.barbeiro.create({ data: {
    nome: "Barbeiro de teste",
    usuario: { create: { nome: "Barbeiro de teste", telefone: `barbeiro-${id}`, papel: "BARBEIRO" } },
  } });
  const servico = await db.servico.create({ data: { nome: "Serviço de teste", duracaoMin: 10, precoCentavos: 5000 } });
  const cliente = await db.cliente.create({ data: { nome: "Cliente recorrente", telefone: `55479${randomInt(10_000_000, 100_000_000)}`, aceitaMensagens: true } });
  const outro = await db.cliente.create({ data: { nome: "Outra pessoa", telefone: `teste-${id}`, aceitaMensagens: false } });
  const jogo = await db.jogo.create({ data: { id, tipo: "ROLETA", nome: "Jogo do teste", ativo: true } });
  const cfg = { ativo: true, ativaDesde: new Date("2026-11-01T03:00:00Z"), whatsapp: false, jogoId: jogo.id };
  await db.avaliacaoConfig.upsert({ where: { id: 1 }, create: { id: 1, ...cfg }, update: cfg });
  await db.configuracao.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  const opts = { clienteIds: [cliente.id] };

  async function visita(fimDoAtendimento: string, adicionalDeId?: string, clienteId = cliente.id) {
    const fim = new Date(fimDoAtendimento);
    return db.agendamento.create({ data: {
      clienteId, barbeiroId: barbeiro.id, servicoId: servico.id, origem: "RECEPCAO", status: "CONCLUIDO",
      inicio: new Date(+fim - 10 * 60_000), fim, precoCentavos: 5000, adicionalDeId,
    } });
  }

  const primeira = await visita("2026-11-20T14:00:00Z");
  const antesDaPublicacao = await visita("2026-11-30T12:00:00Z");
  const maisCedo = await visita("2026-11-30T14:00:00Z");
  const maisTarde = await visita("2026-12-01T14:00:00Z");
  const vencendoDepois = await visita("2026-12-01T17:00:00Z", maisTarde.id);
  const legado = (await assegurarConvitePrimeiraVisita(cliente.id, agora))!;
  assert.equal(legado.agendamentoId, primeira.id);
  assert.equal(legado.jogoId, jogo.id);
  await responderAvaliacao(cliente.id, { conviteId: legado.id, nota: 3 }, agora);

  delete process.env.CAMPEONATO_WHATSAPP_AVALIACOES_HABILITADO;
  process.env.CAMPEONATO_WHATSAPP_HABILITADO = "true";
  assert.equal(await processarConvitesVisita(campanha, opts, agora), 0);
  assert.equal(await db.conviteAvaliacao.count({ where: { clienteId: cliente.id } }), 1);
  process.env.CAMPEONATO_WHATSAPP_AVALIACOES_HABILITADO = "true";
  process.env.BARBEROS_QUARENTENA_RESTAURACAO = "true";
  assert.equal(await processarConvitesVisita(campanha, opts, agora), 0);
  delete process.env.BARBEROS_QUARENTENA_RESTAURACAO;
  process.env.WHATSAPP_PROVIDER = "cloud";
  delete process.env.WHATSAPP_TEMPLATE_AVALIACAO_VISITA;
  assert.equal(await processarConvitesVisita(campanha, opts, agora), 0);
  const cedo = await db.conviteAvaliacao.findUniqueOrThrow({ where: { agendamentoId: maisCedo.id } });
  assert.equal(await db.automacaoEnviada.count({ where: { chave: cedo.id } }), 0, "Sem janela da Cloud não reserva envio");
  assert.equal(await db.conviteAvaliacao.findUnique({ where: { agendamentoId: antesDaPublicacao.id } }), null, "Validação privada não retroage para clientes atendidos antes da publicação");
  process.env.WHATSAPP_PROVIDER = "simulador";
  const contagens = await Promise.all([processarConvitesVisita(campanha, opts, agora), processarConvitesVisita(campanha, opts, agora)]);
  assert.equal(contagens.reduce((a, b) => a + b, 0), 1, "Pode repetir uma rodada sem duplicar a mensagem");
  assert.equal(await db.conviteAvaliacao.findUnique({ where: { agendamentoId: maisTarde.id } }), null, "Serviço adicional ainda em andamento");
  assert.equal(await processarConvitesVisita(campanha, opts, new Date("2026-12-01T18:00:00Z")), 1);
  const tarde = await db.conviteAvaliacao.findUniqueOrThrow({ where: { agendamentoId: maisTarde.id } });
  assert.equal(await db.conviteAvaliacao.findUnique({ where: { agendamentoId: vencendoDepois.id } }), null, "Adicional não ganha segundo convite");
  assert.equal(cedo.campeonatoId, campanha.id);
  assert.equal(tarde.jogoId, null);
  const mensagens = await db.mensagem.findMany({ where: { conversa: { clienteId: cliente.id }, autor: "SISTEMA" }, select: { texto: true } });
  assert(mensagens.some(m => m.texto.includes(`/c/avaliacoes?convite=${cedo.id}`)));
  assert(mensagens.some(m => m.texto.includes(`/c/avaliacoes?convite=${tarde.id}`)));
  assert.equal(mensagens.length, 2);
  assert.equal(await conviteDoCliente(outro.id, cedo.id, agora), null, "Link de visita não permite acessar dados de outra pessoa");
  assert.equal((await conviteDoCliente(cliente.id, tarde.id, agora))?.id, tarde.id);
  await assert.rejects(responderAvaliacao(outro.id, { conviteId: tarde.id, nota: 5 }, agora), { status: 404 });
  const resposta = await responderAvaliacao(cliente.id, { conviteId: cedo.id, nota: 5 }, agora);
  assert.equal(resposta.recompensada, false, "Visitas recorrentes preservam a recompensa exclusiva da primeira visita");
  assert.equal(await db.fichaJogo.count({ where: { clienteId: cliente.id, jogoId: jogo.id, origem: "AVALIACAO" } }), 1);
  assert.equal((await resumoPublicado(barbeiro.id)).media, null);
  assert.equal((await assegurarConvitePrimeiraVisita(cliente.id, agora))?.id, legado.id, "Visita recorrente não substitui convite legado");
  const semWhatsApp = await visita("2026-12-01T15:40:00Z", undefined, outro.id);
  assert.equal(await processarConvitesVisita(campanha, { clienteIds: [outro.id] }, agora), 0);
  const conviteSemWhatsApp = await db.conviteAvaliacao.findUniqueOrThrow({ where: { agendamentoId: semWhatsApp.id } });
  assert.equal(await db.automacaoEnviada.count({ where: { chave: conviteSemWhatsApp.id } }), 0, "Opt-out preserva avaliação no app sem enviar WhatsApp");
  console.log("PASS avaliação por visita: consentimento, janela do WhatsApp, concorrência, agrupamento, autorização, recompensa e privacidade.");
}

main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());

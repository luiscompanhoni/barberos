import type { Prisma } from "@prisma/client";
import { configuracao } from "@/lib/agenda/carregar";
import { enviarAutomacao } from "@/lib/automacoes/enviar";
import { horarioComercial } from "@/lib/automacoes/regras";
import { db } from "@/lib/db";
import { urlSite } from "@/lib/dominios";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { provedorWhatsApp } from "@/lib/whatsapp/canal";
import { notificarCliente } from "@/lib/whatsapp/conversas";
import { recursoPiloto, somenteAtendimentoWhatsApp } from "@/lib/whatsapp/piloto-regras";
import { testeEquipeAtivo } from "@/lib/whatsapp/teste-equipe";
import { configuracaoAvaliacao } from "./configuracao";
import { garantirConvite } from "./convites";

type Campanha = { id: string; inicio: Date; fim: Date; publicadoEm: Date | null; barbeiroIds?: string[] };
const DIA = 86_400_000;

async function prepararConviteDaVisita(campanhaId: string, id: string, clienteId: string,
  filtro: Prisma.AgendamentoWhereInput, validadeDias: number, agora: Date) {
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`jogos:${clienteId}`}))`;
    const visita = await tx.agendamento.findFirst({
      where: { ...filtro, id, clienteId, conviteAvaliacao: null },
      select: { barbeiroId: true, fim: true, adicionais: { where: { status: "CONCLUIDO" }, select: { fim: true } } },
    });
    if (!visita) return;

    const primeira = await garantirConvite(tx, clienteId, agora);
    if (primeira?.agendamentoId === id) return;

    const fim = Math.max(+visita.fim, ...visita.adicionais.map(a => +a.fim));
    await tx.conviteAvaliacao.create({ data: {
      campeonatoId: campanhaId, clienteId, agendamentoId: id, barbeiroId: visita.barbeiroId,
      expiraEm: new Date(fim + validadeDias * DIA),
    } });
  });
}

/** A rotina recebe somente uma campanha publicada. Repetições compartilham a chave do primeiro convite. */
export async function processarConvitesVisita(campanha: Campanha, opts: { clienteIds?: string[] } = {}, agora = new Date()) {
  if (process.env.CAMPEONATO_WHATSAPP_AVALIACOES_HABILITADO !== "true" || !campanha.publicadoEm || quarentenaRestauracao()
    || processoWhatsAppPausado() || agora >= campanha.fim) return 0;
  const inicio = new Date(Math.max(+campanha.inicio, +campanha.publicadoEm));
  if (agora < inicio) return 0;

  const cfg = await configuracaoAvaliacao();
  const visitasConcluidas: Prisma.AgendamentoWhereInput = {
    status: "CONCLUIDO", adicionalDeId: null, fim: { gte: inicio, lt: campanha.fim, lte: agora },
    adicionais: { none: { OR: [
      { status: { notIn: ["CANCELADO", "FALTOU", "CONCLUIDO"] } },
      { status: "CONCLUIDO", fim: { gt: agora } },
    ] } },
    cliente: { excluidoEm: null },
    ...(opts.clienteIds ? { clienteId: { in: opts.clienteIds } } : {}),
    ...(campanha.barbeiroIds ? { barbeiroId: { in: campanha.barbeiroIds } } : {}),
  };
  const recentes = await db.agendamento.findMany({
    where: { ...visitasConcluidas, conviteAvaliacao: null, OR: [
      { fim: { gt: new Date(+agora - cfg.validadeDias * DIA) } },
      { adicionais: { some: { status: "CONCLUIDO", fim: { gt: new Date(+agora - cfg.validadeDias * DIA) } } } },
    ] },
    select: { id: true, clienteId: true }, orderBy: [{ fim: "asc" }, { id: "asc" }], take: 100,
  });
  for (const visita of recentes) {
    await prepararConviteDaVisita(campanha.id, visita.id, visita.clienteId, visitasConcluidas, cfg.validadeDias, agora);
  }

  const fuso = (await configuracao()).fuso;
  if (!horarioComercial(+agora, fuso)) return 0;

  const provedor = provedorWhatsApp();
  const nomeModelo = process.env.WHATSAPP_TEMPLATE_AVALIACAO_VISITA?.trim();
  const template = nomeModelo && /^[a-z0-9_]{1,512}$/.test(nomeModelo) ? nomeModelo : undefined;
  const registros = await db.automacaoEnviada.findMany({
    where: { tipo: "AVALIACAO", criadoEm: { gte: inicio } }, select: { chave: true },
  });
  const convites = await db.conviteAvaliacao.findMany({
    where: {
      OR: [{ campeonatoId: campanha.id }, { campeonatoId: null }],
      id: { notIn: registros.map(r => r.chave) }, respondidaEm: null, expiraEm: { gt: agora },
      agendamento: visitasConcluidas,
      cliente: {
        aceitaMensagens: true, excluidoEm: null,
        NOT: { conversa: { is: { recusaAutomaticas: true } } },
        ...(provedor === "cloud" && !template ? {
          conversa: { is: { ultimaEntradaEm: { gt: new Date(+agora - DIA), lte: agora } } },
        } : {}),
      },
    },
    select: { id: true, clienteId: true, agendamentoId: true, jogoId: true, cliente: { select: { nome: true, telefone: true } } },
    orderBy: [{ criadoEm: "asc" }, { id: "asc" }], take: 100,
  });
  let enviados = 0;
  for (const c of convites) {
    if (processoWhatsAppPausado() || quarentenaRestauracao()) break;
    const titular = await db.cliente.findUnique({
      where: { id: c.clienteId, telefone: c.cliente.telefone, aceitaMensagens: true, excluidoEm: null }, select: { id: true },
    });
    if (!titular) continue;
    const link = `${urlSite()}/c/avaliacoes?convite=${encodeURIComponent(c.id)}`;
    const nome = c.cliente.nome.trim().split(/\s+/)[0];
    const texto = `Fala, ${nome || "tudo bem"}! Aqui é o Leonel da Black. Como foi seu atendimento? A avaliação é opcional, e o barbeiro recebe os resultados em conjunto.${c.jogoId ? " Qualquer nota válida libera uma jogada." : ""} Avalie no app: ${link}`;
    const destino = { tipo: "AVALIACAO" as const, chave: c.id, clienteId: c.clienteId, agendamentoId: c.agendamentoId, telefone: c.cliente.telefone, texto };
    if (await enviarAutomacao(destino, async () => {
      const saida = await notificarCliente(destino.telefone, texto, { template, apenasTextoLivre: !template });
      if (saida.ok && provedor !== "simulador" && (!("wamid" in saida) || !saida.wamid)) {
        return { ...saida, ok: false, erro: "Canal não confirmou o envio." };
      }
      return saida;
    })) enviados++;
  }
  return enviados;
}

function processoWhatsAppPausado() {
  return process.env.WHATSAPP_ENVIOS_BLOQUEADOS === "true" || recursoPiloto() || somenteAtendimentoWhatsApp() || testeEquipeAtivo();
}

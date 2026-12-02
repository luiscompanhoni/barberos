import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { primeiraVisitaElegivel } from "./regras";

type Tx = Prisma.TransactionClient;

/** Mesmo lock dos jogos: convite e ficha de atendimento não podem se antecipar entre si. */
export async function garantirConvite(tx: Tx, clienteId: string, agora = new Date()) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`jogos:${clienteId}`}))`;
  const existente = await tx.conviteAvaliacao.findFirst({ where: { clienteId, campeonatoId: null } });
  if (existente) return existente;
  const cfg = await tx.avaliacaoConfig.findUnique({ where: { id: 1 } });
  if (!cfg?.ativo || !cfg.ativaDesde) return null;
  // Consultar todo o histórico impede transformar cliente recorrente em primeira visita.
  const primeira = await tx.agendamento.findFirst({
    where: { clienteId, status: "CONCLUIDO", adicionalDeId: null },
    orderBy: [{ inicio: "asc" }, { id: "asc" }], select: { id: true, barbeiroId: true, fim: true },
  });
  if (!primeira || !primeiraVisitaElegivel({ ...cfg, primeiraFim: primeira.fim, agora })) return null;
  if (await tx.conviteAvaliacao.findUnique({ where: { agendamentoId: primeira.id }, select: { id: true } })) return null;
  return tx.conviteAvaliacao.create({ data: {
    clienteId, agendamentoId: primeira.id, barbeiroId: primeira.barbeiroId,
    jogoId: cfg.jogoId, recompensaValidadeDias: cfg.recompensaValidadeDias,
    expiraEm: new Date(primeira.fim.getTime() + cfg.validadeDias * 86_400_000),
  } });
}

export async function assegurarConvitePrimeiraVisita(clienteId: string, agora = new Date()) {
  return db.$transaction(tx => garantirConvite(tx, clienteId, agora));
}

/** Retira somente o evento que ganha ficha pela avaliação, inclusive adicionais da mesma visita. */
export async function atendimentoCondicionadoAvaliacao(tx: Tx, clienteId: string, jogoId: string, agora = new Date()) {
  const convite = await garantirConvite(tx, clienteId, agora);
  return convite?.jogoId === jogoId ? convite.agendamentoId : null;
}

export async function conviteDoCliente(clienteId: string, conviteId?: string, agora = new Date()) {
  const primeira = conviteId ? null : await assegurarConvitePrimeiraVisita(clienteId, agora);
  const pendente = { respondidaEm: null, expiraEm: { gt: agora }, agendamento: { status: "CONCLUIDO" as const } };
  const detalhes = {
    resposta: { select: { id: true } }, jogo: { select: { nome: true } },
    agendamento: { select: { fim: true } }, barbeiro: { select: { nome: true } },
  } satisfies Prisma.ConviteAvaliacaoInclude;
  const convite = await db.conviteAvaliacao.findFirst({
    where: conviteId ? { clienteId, id: conviteId } : { clienteId, ...pendente },
    orderBy: [{ criadoEm: "asc" }, { id: "asc" }],
    include: detalhes,
  }) ?? (primeira ? await db.conviteAvaliacao.findUnique({
    where: { id: primeira.id }, include: detalhes,
  }) : null);
  if (!convite) return null;
  const outro = convite.resposta || conviteId ? await db.conviteAvaliacao.findFirst({
    where: { clienteId, id: { not: convite.id }, ...pendente }, select: { id: true },
  }) : null;
  return { id: convite.id, expiraEm: convite.expiraEm.toISOString(), respondida: !!convite.resposta,
    expirada: !convite.resposta && convite.expiraEm <= agora, barbeiro: convite.barbeiro.nome,
    primeiraVisita: !convite.campeonatoId, fimDaVisita: convite.agendamento.fim.toISOString(),
    outroConviteId: outro?.id ?? null,
    recompensa: convite.jogoId ? { jogoId: convite.jogoId, nome: convite.jogo?.nome ?? "Jogo", validadeDias: convite.recompensaValidadeDias } : null };
}

import type { Prisma } from "@prisma/client";
import { ErroNegocio } from "@/lib/erros";

export async function conferirTrocaDeCliente(tx: Prisma.TransactionClient, ids: string[]) {
  const vinculo = await tx.agendamento.findFirst({
    where: { id: { in: ids }, OR: [
      { antecipado: { isNot: null } }, { premiosGanhos: { some: {} } }, { jornadaRoleta: { isNot: null } },
      { conviteAvaliacao: { isNot: null } }, { ofertasRecompra: { some: {} } }, { recompraOriginada: { isNot: null } },
    ] }, select: { id: true },
  });
  if (vinculo) throw new ErroNegocio("Esse atendimento tem cobrança, prêmio ou outro registro em nome do cliente atual. A data e o horário podem ser ajustados mantendo o mesmo cliente.", 409, "titular_vinculado");
}

/** Uma comanda só acompanha a reserva se for exclusiva do atendimento e ainda editável. */
export async function comandaParaEditarAgenda(tx: Prisma.TransactionClient, ids: string[], clienteId: string) {
  const itens = await tx.itemComanda.findMany({
    where: { agendamentoId: { in: ids } }, distinct: ["comandaId"], select: { comandaId: true },
  });
  if (!itens.length) return null;
  const [{ comandaId }] = itens;
  await tx.$queryRaw`SELECT 1 FROM comandas WHERE id = ${comandaId} FOR UPDATE`;
  const c = await tx.comanda.findUnique({
    where: { id: comandaId },
    select: { clienteId: true, status: true, descontoCentavos: true, _count: { select: { pagamentos: true, linksPagamento: true } },
      itens: { select: { agendamentoId: true } } },
  });
  if (itens.length !== 1 || !c || c.clienteId !== clienteId || c.status !== "ABERTA" ||
      c.descontoCentavos || c._count.pagamentos || c._count.linksPagamento ||
      c.itens.some(i => !i.agendamentoId || !ids.includes(i.agendamentoId)) ||
      await tx.premioGanho.count({ where: { comandaId } })) {
    throw new ErroNegocio("A comanda já tem cobrança, desconto ou outros itens. Revise a comanda antes de alterar o cliente, o serviço ou o barbeiro.", 409, "comanda_vinculada");
  }
  return comandaId;
}

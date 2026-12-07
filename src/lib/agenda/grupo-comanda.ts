import type { Prisma } from "@prisma/client";
import { ErroNegocio } from "@/lib/erros";

export const VINCULO_AGENDA_COMANDA = { select: { id: true, adicionalDeId: true } } as const;

/** Comandas antigas podem ter agregado atendimentos de datas diferentes. */
export function conferirGrupoDaComanda(itens: { agendamento: { id: string; adicionalDeId: string | null } | null }[]) {
  const grupos = new Set(itens.flatMap(({ agendamento: a }) => a ? [a.adicionalDeId ?? a.id] : []));
  if (grupos.size > 1) {
    throw new ErroNegocio("Esta comanda reúne agendamentos diferentes. Revise os itens e separe os atendimentos antes de cobrar ou fechar.", 409, "comanda_multiplos_atendimentos");
  }
}

/** Consulta itens do grupo, inclusive serviços já cancelados. */
export async function grupoTemComanda(tx: Prisma.TransactionClient, id: string, opts: { somenteSeGrupo?: boolean; adicionalDeId?: string | null } = {}) {
  const filhos = await tx.agendamento.findMany({ where: { adicionalDeId: id }, select: { id: true } });
  if (opts.somenteSeGrupo && !opts.adicionalDeId && !filhos.length) return false;
  return !!await tx.itemComanda.findFirst({ where: { agendamentoId: { in: [id, ...filhos.map(f => f.id)] } }, select: { id: true } });
}

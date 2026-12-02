import type { Prisma } from "@prisma/client";
import { carregarDia } from "@/lib/agenda/carregar";
import { subtrair } from "@/lib/agenda/disponibilidade";
import { diaSemana } from "@/lib/agenda/tempo";

/** A lista comercial acompanha as folgas e os bloqueios integrais do profissional. */
export async function atendimentosValidos(tx: Prisma.TransactionClient, barbeiroId: string | null, data: string, fuso: string) {
  if (!barbeiroId) return diaSemana(data) !== 0;
  const b = await tx.barbeiro.findFirst({ where: { id: barbeiroId, ativo: true }, select: { id: true } });
  if (!b) return false;
  const dia = (await carregarDia(data, [barbeiroId], { fuso, c: tx })).get(barbeiroId);
  return !!dia && subtrair(dia.janelas, dia.bloqueios).length > 0;
}

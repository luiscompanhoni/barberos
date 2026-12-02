import type { Prisma } from "@prisma/client";

export async function fichaDoEnvio(tx: Prisma.TransactionClient, jogoId: string, clienteId: string, envioId: string, expiraEm: Date) {
  const chave = { jogoId, clienteId, origem: "CAMPANHA" as const, referencia: `envio:${envioId}` };
  await tx.fichaJogo.createMany({ data: [{ ...chave, expiraEm }], skipDuplicates: true });
  const ficha = await tx.fichaJogo.findUniqueOrThrow({ where: { jogoId_clienteId_origem_referencia: chave }, select: { id: true } });
  return ficha.id;
}

import type { Prisma } from "@prisma/client";
import { telefoneCanonico } from "./webhook";

export async function recusouMensagensWhatsApp(tx: Pick<Prisma.TransactionClient, "cliente" | "conversa">, telefone: string) {
  const canonico = telefoneCanonico(telefone);
  const telefones = new Set([telefone, canonico]);
  if (canonico.length === 13) {
    const legado = canonico.slice(0, 4) + canonico.slice(5);
    if (telefoneCanonico(legado) === canonico) telefones.add(legado);
  }
  const em = { in: [...telefones] };
  const [cliente, conversa] = await Promise.all([
    tx.cliente.findFirst({ where: { telefone: em, aceitaMensagens: false }, select: { id: true } }),
    tx.conversa.findFirst({ where: { telefone: em, instagramIgsid: null, recusaAutomaticas: true }, select: { id: true } }),
  ]);
  return !!(cliente || conversa);
}

/** A mesma trava é usada pelo gatilho de cadastro e pelo pedido do contato. */
export async function travarPreferencia(tx: Prisma.TransactionClient, telefone: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`whatsapp-optout:${telefone}`}, 0))`;
}

/** A troca de número segue a ordem adotada pelo gatilho do banco. */
export async function travarMudancaTelefone(tx: Prisma.TransactionClient, anterior: string, novo: string) {
  for (const telefone of [...new Set([anterior, novo])].sort()) await travarPreferencia(tx, telefone);
}

/** Chamar após travar o telefone; reativar exige uma ação explícita do titular. */
export async function atualizarPreferencia(tx: Prisma.TransactionClient, telefone: string, aceita: boolean) {
  await tx.conversa.updateMany({ where: { telefone }, data: { recusaAutomaticas: !aceita } });
  return tx.cliente.updateMany({ where: { telefone }, data: { aceitaMensagens: aceita } });
}

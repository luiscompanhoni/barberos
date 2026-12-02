import { db } from "@/lib/db";
import { publicar } from "@/lib/eventos";
import { obterConversa } from "./conversas";
import { telefoneCanonico, type SaidaEvolution } from "./webhook";

/** Espelha uma saída já entregue ao WhatsApp sem criar um turno de atendimento. */
export async function espelharSaidaEvolution(saida: SaidaEvolution) {
  if (await db.mensagem.findUnique({ where: { wamid: saida.wamid }, select: { id: true } })) return;
  const telefone = telefoneCanonico(saida.waId);
  const conversa = await db.conversa.findUnique({ where: { telefone }, select: { id: true } })
    ?? await obterConversa(telefone);
  const inserida = await db.$transaction(async tx => {
    const { count } = await tx.mensagem.createMany({
      data: { conversaId: conversa.id, autor: "EQUIPE", texto: saida.texto, wamid: saida.wamid, criadoEm: saida.quando },
      skipDuplicates: true,
    });
    if (!count) return false;
    await tx.conversa.updateMany({
      where: { id: conversa.id, atualizadoEm: { lt: saida.quando } },
      data: { atualizadoEm: saida.quando },
    });
    return true;
  });
  if (inserida) publicar({ tipo: "conversa", conversaId: conversa.id });
}

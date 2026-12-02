import { configuracao } from "@/lib/agenda/carregar";
import { dataLocal } from "@/lib/agenda/tempo";
import { db } from "@/lib/db";
import { ErroNegocio, naoEncontrado } from "@/lib/erros";
import { CAMPANHA_CHECKLIST_DEZEMBRO, retornoChecklistSchema } from "./dezembro-regras";

export async function registrarRetornoDezembro(token: string, itemId: string, valor: unknown) {
  const retornoEquipe = retornoChecklistSchema.parse(valor);
  const hoje = new Date(dataLocal(Date.now(), (await configuracao()).fuso) + "T00:00:00Z");
  const escopo = { id: itemId, data: hoje, campanha: CAMPANHA_CHECKLIST_DEZEMBRO,
    pessoa: { token, ativo: true, funcao: { not: null } } } as const;
  const r = await db.checklistItem.updateMany({
    where: { ...escopo, OR: [{ avaliacao: null }, { avaliacao: "RE" }] },
    data: { retornoEquipe, feito: false, feitoEm: null, feitoPor: null },
  });
  if (!r.count) {
    if (await db.checklistItem.findFirst({ where: escopo, select: { id: true } })) {
      throw new ErroNegocio("Essa tarefa já foi validada.", 409, "validada");
    }
    throw naoEncontrado("Tarefa do dia");
  }
  return retornoEquipe;
}

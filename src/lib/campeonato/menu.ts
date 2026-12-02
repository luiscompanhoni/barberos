import type { Sessao } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { CAMPEONATO_ID, habilitado } from "./campanha";

export async function apareceNoMenuCampeonato(s: Sessao) {
  if (!habilitado()) return false;
  if (s.papel === "DONO") return true;
  return !!await db.campeonato.findFirst({ where: { id: CAMPEONATO_ID,
    OR: [{ revisorUsuarioId: s.usuarioId }, { participantes: { some: { usuarioId: s.usuarioId } } }],
  }, select: { id: true } });
}

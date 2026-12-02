import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { dataLocal, instanteLocal, minutosLocal, somarDias } from "./tempo";

export type AgendaNatal = { barbeiroId: string; servicoId: string; vagasUsadas: number };
type Horario = { barbeiroId: string; servicoId: string; inicio: number; fuso: string };

export function vagasDeNatal(data: string) {
  return data === "2026-12-23" || data === "2026-12-24" ? 5 : null;
}

export function tarifaDeNatal(natal: AgendaNatal | null | undefined, horario: Horario) {
  if (!natal || natal.barbeiroId !== horario.barbeiroId || natal.servicoId !== horario.servicoId) return null;
  const data = dataLocal(horario.inicio, horario.fuso);
  if (!data.startsWith("2026-12-") || data === "2026-12-25") return null;
  const vagas = vagasDeNatal(data);
  if (vagas !== null) return { avulso: 8000, adicionalPlano: 2500, aceitaPlano: natal.vagasUsadas < vagas };
  if (data === "2026-12-28" || minutosLocal(horario.inicio, horario.fuso) >= 17 * 60) {
    return { avulso: 7500, adicionalPlano: 1500, aceitaPlano: true };
  }
  return null;
}

/** Na gravação, carregar sob a trava do barbeiro usada por todas as reservas. */
export async function carregarAgendaNatal(
  config: { agendaNatalBarbeiroId?: string | null; agendaNatalServicoId?: string | null } | null, barbeiroId: string, data: string, fuso: string,
  ignorar: string[] = [], c: Prisma.TransactionClient = db,
): Promise<AgendaNatal | null> {
  if (!data.startsWith("2026-12-") || config?.agendaNatalBarbeiroId !== barbeiroId || !config.agendaNatalServicoId) return null;
  const servicoId = config.agendaNatalServicoId;
  const vagasUsadas = vagasDeNatal(data) === null ? 0 : await c.agendamento.count({ where: {
    barbeiroId, servicoId,
    inicio: { gte: new Date(instanteLocal(data, 0, fuso)), lt: new Date(instanteLocal(somarDias(data, 1), 0, fuso)) },
    assinaturaId: { not: null }, status: { not: "CANCELADO" }, id: { notIn: ignorar },
  } });
  return { barbeiroId, servicoId, vagasUsadas };
}

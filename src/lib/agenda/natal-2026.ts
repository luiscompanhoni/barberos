import { dataLocal, minutosLocal } from "./tempo";

export type AgendaNatal = { servicoId: string };
type Horario = { servicoId: string; inicio: number; fuso: string };

const limitePlano: Record<string, number> = {
  "2026-12-21": 17 * 60,
  "2026-12-22": 17 * 60,
  "2026-12-23": 12 * 60,
  "2026-12-24": 0,
  "2026-12-30": 0,
  "2026-12-31": 0,
};

export function tarifaDeNatal(natal: AgendaNatal | null | undefined, horario: Horario) {
  if (natal?.servicoId !== horario.servicoId) return null;
  const limite = limitePlano[dataLocal(horario.inicio, horario.fuso)];
  if (limite === undefined) return null;
  return { avulso: 8000, assinante: 6500, aceitaPlano: minutosLocal(horario.inicio, horario.fuso) < limite };
}

export function carregarAgendaNatal(config: { agendaNatalServicoId?: string | null } | null, data: string): AgendaNatal | null {
  const servicoId = config?.agendaNatalServicoId;
  return servicoId && limitePlano[data] !== undefined ? { servicoId } : null;
}

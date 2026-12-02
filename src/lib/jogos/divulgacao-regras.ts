import type { JogoPremio, StatusAgendamento } from "@prisma/client";

export const LINKS_ROLETA = {
  RADIO: { caminho: "estacao-alto-vale", nome: "Estação Alto Vale" },
  BLACK: { caminho: "instagram-black", nome: "Instagram da Black" },
} as const;
export type OrigemDivulgacao = keyof typeof LINKS_ROLETA;

export function origemDaDivulgacao(caminho: string): OrigemDivulgacao | null {
  return (Object.keys(LINKS_ROLETA) as OrigemDivulgacao[]).find(origem => LINKS_ROLETA[origem].caminho === caminho) ?? null;
}

export function roletaPermiteDivulgacao(premios: Pick<JogoPremio, "tipo" | "chanceBps" | "estoque" | "limiteMensal">[]) {
  const ativos = premios.filter(premio => premio.chanceBps > 0);
  return ativos.every(premio => premio.tipo !== "NADA") &&
    ativos.some(premio => premio.estoque === null && premio.limiteMensal === null);
}

export function etapaDaDivulgacao(d: { jogou: boolean; ganhou: boolean; abriuAgenda?: boolean; status: StatusAgendamento | null; resgatou: boolean }) {
  if (d.resgatou) return "Resgatou o prêmio";
  if (d.status === "FALTOU") return "Faltou ao atendimento";
  if (d.status === "CANCELADO") return "Cancelou o atendimento";
  if (d.status === "CHEGOU" || d.status === "EM_ATENDIMENTO" || d.status === "CONCLUIDO") return "Compareceu";
  if (d.status) return "Agendou atendimento";
  if (d.abriuAgenda) return "Abriu a agenda e ainda não marcou";
  if (d.ganhou) return "Ganhou e ainda não marcou";
  return d.jogou ? "Girou a roleta" : "Confirmou o número";
}

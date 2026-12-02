import type { Agendamento, Prisma, StatusAgendamento } from "@prisma/client";
import { ErroNegocio } from "@/lib/erros";

export const conflitoHorario = () =>
  new ErroNegocio("Esse horário acabou de ser ocupado. Escolha outro.", 409, "conflito_horario");
export function ehConflitoNoBanco(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.includes("agendamentos_sem_sobreposicao") || msg.includes("23P01");
}

export type HorarioEsperado = { inicio: Date; fim: Date; barbeiroId: string; clienteId: string };

export function conferirHorarioEsperado(atual: HorarioEsperado & { status: StatusAgendamento }, esperado?: HorarioEsperado) {
  if (esperado && (+esperado.inicio !== +atual.inicio || +esperado.fim !== +atual.fim ||
    esperado.barbeiroId !== atual.barbeiroId || esperado.clienteId !== atual.clienteId ||
    !["MARCADO", "CONFIRMADO"].includes(atual.status) || +atual.inicio <= Date.now())) throw conflitoHorario();
}


export type OpcoesAlteracaoAgenda = {
  esperado?: HorarioEsperado;
  semAviso?: boolean;
  aoSalvar?: (tx: Prisma.TransactionClient, novo: Agendamento) => Promise<unknown>;
};

import type { Prisma } from "@prisma/client";
import { ErroNegocio } from "@/lib/erros";
import { carregarDia } from "./carregar";
import { contido, sobrepoe, type Intervalo } from "./disponibilidade";
import { dataLocal, minParaHhmm, minutosLocal } from "./tempo";

const MIN = 60_000;
export const conflitoHorario = () =>
  new ErroNegocio("Esse horário acabou de ser ocupado. Escolha outro.", 409, "conflito_horario");
export function ehConflitoNoBanco(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.includes("agendamentos_sem_sobreposicao") || msg.includes("23P01");
}

type Tx = Prisma.TransactionClient;

export async function travarBarbeiro(tx: Tx, barbeiroId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${barbeiroId}))`;
}

/**
 * Confere se [inicio, fim) cabe na agenda do barbeiro: dentro do expediente,
 * fora de bloqueios e sem encostar em outro atendimento (com o intervalo entre
 * clientes). O banco ainda garante a nao sobreposicao como ultima barreira.
 */
export async function validarEncaixe(
  tx: Tx,
  barbeiroId: string,
  int: Intervalo,
  opts: { fuso: string; intervaloEntreClientes: number; ignorarAgendamentoId?: string; ignorarAgendamentoIds?: string[] },
) {
  await travarBarbeiro(tx, barbeiroId);
  const profissional = await tx.barbeiro.findFirst({ where: { id: barbeiroId, ativo: true }, select: { id: true, usuarioId: true } });
  if (!profissional) throw new ErroNegocio("O barbeiro está inativo.", 409);
  if (profissional.usuarioId && await tx.entrevistaRecrutamento.findFirst({ where: { donoId: profissional.usuarioId, estado: "CONFIRMADA", inicio: { lt: new Date(int.fim) }, fim: { gt: new Date(int.inicio) } }, select: { id: true } })) throw new ErroNegocio("O profissional tem uma entrevista confirmada nesse horário.", 409, "conflito_entrevista");
  const data = dataLocal(int.inicio, opts.fuso);
  if (dataLocal(int.fim - 1, opts.fuso) !== data) {
    throw new ErroNegocio("O atendimento precisa começar e terminar no mesmo dia.");
  }
  const dia = (await carregarDia(data, [barbeiroId], { fuso: opts.fuso, ignorarAgendamentoId: opts.ignorarAgendamentoId, ignorarAgendamentoIds: opts.ignorarAgendamentoIds, c: tx })).get(barbeiroId)!;

  if (!contido(int, dia.janelas)) {
    throw new ErroNegocio(
      `Fora do expediente do barbeiro (${minParaHhmm(minutosLocal(int.inicio, opts.fuso))}). ` +
        "Ajuste o expediente do dia antes de encaixar.",
      422,
      "fora_expediente",
    );
  }
  const bloqueio = dia.bloqueios.find((b) => sobrepoe(b, int));
  if (bloqueio) {
    throw new ErroNegocio(`Agenda fechada nesse horário${bloqueio.motivo ? ` (${bloqueio.motivo})` : ""}.`, 422, "agenda_fechada");
  }
  const folga = opts.intervaloEntreClientes * MIN;
  if (dia.agendamentos.some((a) => sobrepoe({ inicio: a.inicio - folga, fim: a.fim + folga }, int))) {
    throw conflitoHorario();
  }
}

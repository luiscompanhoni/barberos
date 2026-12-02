import type { Agendamento, Prisma } from "@prisma/client";
import { precificar } from "@/lib/assinaturas/agenda";
import { ErroNegocio } from "@/lib/erros";
import { servicoDoBarbeiro } from "./carregar";
import { dataLocal } from "./tempo";

/** Revalida propostas já enviadas ou a reativação de uma vaga que deixou de contar no plano. */
export async function revalidarCoberturaEquipe(tx: Prisma.TransactionClient, ag: Agendamento, destino: { barbeiroId: string; inicio: number; fuso: string }) {
  if (!ag.assinaturaId && !ag.agendaEspecial && !dataLocal(destino.inicio, destino.fuso).startsWith("2026-12-")) return;
  const servico = await servicoDoBarbeiro(destino.barbeiroId, ag.servicoId, tx);
  if (!servico) throw new ErroNegocio("O profissional não realiza mais este serviço.", 409);
  const preco = await precificar({ clienteId: ag.clienteId, servicoId: ag.servicoId, barbeiroId: destino.barbeiroId,
    inicio: destino.inicio, precoBase: servico.precoCentavos, fuso: destino.fuso, ignorarAgendamentoId: ag.id, ...(!ag.assinaturaId ? { forcarAvulso: true } : {}), c: tx });
  if (!ag.assinaturaId && !ag.agendaEspecial && !preco.agendaEspecial) return;
  if (preco.assinaturaId !== ag.assinaturaId || preco.precoCentavos !== ag.precoCentavos) {
    throw new ErroNegocio("A cobertura do plano para esse horário mudou.", 409, "cobertura_alterada");
  }
}

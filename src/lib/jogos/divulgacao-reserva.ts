import { db } from "@/lib/db";
import { ErroNegocio } from "@/lib/erros";
import { FICHA_INDIVIDUAL_DIVULGACAO } from "./divulgacao-config";

export async function premioDivulgacaoParaReserva(clienteId: string | undefined, inicio: Date, servicos: string[]) {
  const indisponivel = new ErroNegocio("O prêmio da campanha não está disponível para este horário. Confira a validade com o cliente antes de marcar.", 409, "premio_indisponivel");
  if (!clienteId) throw indisponivel;
  const premios = await db.premioGanho.findMany({
    where: {
      clienteId, jogada: { OR: [{ divulgacaoRoleta: { clienteId } }, { bonusDaDivulgacao: { clienteId } }, { ficha: FICHA_INDIVIDUAL_DIVULGACAO }] },
      OR: [{ expiraEm: null }, { expiraEm: { gte: inicio } }],
      AND: [{ OR: [
        { tipo: { not: "CREDITO" }, status: "DISPONIVEL" },
        { tipo: "CREDITO", status: "UTILIZADO" },
      ] }],
    },
    orderBy: [{ criadoEm: "asc" }, { id: "asc" }],
    select: { id: true, tipo: true, servicoId: true, beneficioId: true },
  });
  for (const premio of premios) {
    if (premio.tipo === "SERVICO" && (!premio.servicoId || !servicos.includes(premio.servicoId))) continue;
    if (premio.tipo !== "CREDITO") return premio.id;
    const credito = premio.beneficioId && await db.beneficio.findFirst({
      where: { id: premio.beneficioId, clienteId, status: "DISPONIVEL", valorCentavos: { gt: 0 },
        OR: [{ expiraEm: null }, { expiraEm: { gte: inicio } }] },
      select: { id: true },
    });
    // Crédito é usado na comanda do atendimento, sem ID de prêmio na reserva.
    if (credito) return undefined;
  }
  if (premios.some(premio => premio.tipo === "SERVICO")) {
    throw new ErroNegocio("O prêmio vale para outro serviço. Confira qual serviço está no prêmio antes de marcar.", 409, "premio_servico");
  }
  throw indisponivel;
}

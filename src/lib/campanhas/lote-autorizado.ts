import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { estadoPiloto } from "@/lib/whatsapp/piloto";

type CampanhaRevisada = { id: string; segmentos: string[]; mensagem: string; jogoId: string | null; limiteDiario: number };
export type LoteAutorizado = { campanhaId: string; clienteIds: string[]; revisao: string };

/**
 * O lote autorizado só existia para liberar um lote enquanto a trava global de envios
 * (WHATSAPP_ENVIOS_BLOQUEADOS, removida) estava ligada. Sem a trava, segue o mesmo
 * comportamento de antes com ela desligada: nenhum lote avulso é configurado.
 */
export function loteAutorizadoConfigurado(): LoteAutorizado | null {
  return null;
}

export async function loteAutorizadoDisponivel() {
  const lote = loteAutorizadoConfigurado();
  return lote && !(await estadoPiloto())?.ativo ? lote : null;
}

export function revisaoDaCampanha(campanha: CampanhaRevisada) {
  const { id, segmentos, mensagem, jogoId, limiteDiario } = campanha;
  return createHash("sha256").update(JSON.stringify([2, id, segmentos, mensagem, jogoId, limiteDiario])).digest("hex");
}

export function campanhaConferida(campanha: CampanhaRevisada, lote: LoteAutorizado) {
  return campanha.id === lote.campanhaId && campanha.limiteDiario >= lote.clienteIds.length && revisaoDaCampanha(campanha) === lote.revisao;
}

export function identificadorDoLote(lote: LoteAutorizado) {
  return createHash("sha256").update(JSON.stringify([lote.revisao, [...lote.clienteIds].sort()])).digest("hex");
}

/** Uma fila anterior à confirmação do lote no painel nunca recebe a autorização. */
export async function loteAutorizadoConfirmado(lote: LoteAutorizado) {
  return !!await db.auditoria.findFirst({
    where: {
      entidade: "campanha", entidadeId: lote.campanhaId, acao: "liberar_lote",
      dados: { path: ["autorizacao"], equals: identificadorDoLote(lote) },
    },
    select: { id: true },
  });
}

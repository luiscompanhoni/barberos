import { db } from "@/lib/db";
import { publicar } from "@/lib/eventos";
import type Anthropic from "@anthropic-ai/sdk";

export const FERRAMENTA_ATENDENTE: Anthropic.Beta.BetaTool = {
  name: "chamar_atendente",
  description: "Passa a conversa para uma pessoa da equipe (o bot para de responder). Use para respeitar um pedido claro de atendimento humano, tratar um caso que exige equipe ou continuar uma pendência após a verificação possível.",
  input_schema: {
    type: "object",
    properties: {
      motivo: { type: "string", description: "Motivo do encaminhamento, sem CPF, cartão ou segredo." },
      resumo: { type: "string", description: "Resumo interno: pedido do cliente, o que foi realmente verificado e pendência/próximo passo. Sem dados de cartão, CPF, senha, OTP ou links individuais." },
    },
    required: ["motivo"], additionalProperties: false,
  },
};

export type TurnoDeTransferencia = { entradaId?: string; ultimaEntradaEm: Date | null; recusaAutomaticas: boolean };

export function textoSemDadosDeAcesso(texto: string) {
  return texto.replace(/https?:\/\/\S+/gi, "[link omitido]")
    .replace(/\b\d{3}[. ]?\d{3}[. ]?\d{3}[- ]?\d{2}\b/g, "[documento omitido]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[número omitido]")
    .replace(/\b(c[oó]digo(?: de acesso)?|otp|cvv)\s*(?:é|e|:|=)?\s*\*?\d{3,8}\*?/gi, "$1 [omitido]")
    .replace(/\b(senha|token)\s*(?:é|:|=)\s*\S+/gi, "$1 [omitido]")
    .replace(/\b(CONFIRMAR|ACEITO|RECUSO)\s+#?[\da-f]{8}\b/gi, "$1 [omitido]");
}

/** A condição usa a versão da conversa que originou a decisão e protege a janela entre consulta e gravação. */
export async function transferirComNota(conversaId: string, nota: string, turno?: TurnoDeTransferencia) {
  const mudou = await db.$transaction(async tx => {
    if (turno) {
      const entrada = turno.entradaId ? await tx.mensagem.findFirst({
        where: { conversaId, autor: "CLIENTE" }, orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
        select: { wamid: true, criadoEm: true, id: true },
      }) : null;
      if (turno.entradaId && entrada?.wamid !== turno.entradaId) return false;
      const atual = await tx.conversa.updateMany({
        where: { id: conversaId, estado: "BOT", ultimaEntradaEm: turno.ultimaEntradaEm, recusaAutomaticas: turno.recusaAutomaticas,
          ...(entrada ? { mensagens: { none: { autor: "CLIENTE", OR: [
            { criadoEm: { gt: entrada.criadoEm } }, { criadoEm: entrada.criadoEm, id: { gt: entrada.id } },
          ] } } } : {}),
        }, data: { estado: "HUMANO" },
      });
      if (!atual.count) return false;
    } else await tx.conversa.update({ where: { id: conversaId }, data: { estado: "HUMANO" } });
    await tx.mensagem.create({ data: { conversaId, autor: "NOTA", texto: textoSemDadosDeAcesso(nota) } });
    return true;
  });
  if (mudou) publicar({ tipo: "conversa", conversaId });
  return mudou;
}

export function transferirComResumo(conversaId: string, motivo: string, resumo?: string, turno?: TurnoDeTransferencia) {
  return transferirComNota(conversaId, `Bot pediu atendente: ${motivo}${resumo ? `\nResumo: ${resumo}` : ""}`, turno);
}

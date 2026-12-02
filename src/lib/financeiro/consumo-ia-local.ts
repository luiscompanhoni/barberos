import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { db } from "@/lib/db";

const ENTIDADE = "consumo_api_ia";
const ACAO = "consumo_api_ia.registrado";

type RespostaDaApi = {
  id: string;
  usage: Pick<Anthropic.Beta.BetaUsage, "input_tokens" | "cache_creation_input_tokens" | "cache_read_input_tokens" | "output_tokens">;
};

export type ConsumoIaLocal = {
  totalTokens: number;
  tokensEntrada: number;
  tokensSaida: number;
  requisicoes: number;
  desde: string;
};

/** Registra uma resposta real da Anthropic, inclusive quando a aplicação não usa o resultado. */
export async function registrarConsumoIaLocal(resposta: RespostaDaApi) {
  try {
    const { input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens } = resposta.usage;
    const entradas = [input_tokens, cache_creation_input_tokens ?? 0, cache_read_input_tokens ?? 0];
    if (!resposta.id || ![...entradas, output_tokens].every(n => Number.isSafeInteger(n) && n >= 0)) return;
    const tokensEntrada = entradas.reduce((soma, n) => soma + n, 0);
    if (!Number.isSafeInteger(tokensEntrada + output_tokens)) return;

    const hash = createHash("sha256").update(resposta.id).digest("hex");
    await db.auditoria.createMany({
      skipDuplicates: true,
      data: { id: `${ENTIDADE}:${hash}`, acao: ACAO, entidade: ENTIDADE, entidadeId: "anthropic", dados: { tokensEntrada, tokensSaida: output_tokens } },
    });
  } catch {
    console.warn("[consumo-api] Falha ao registrar o uso da Anthropic.");
  }
}

/** Janela semiaberta, definida pelo mês do Financeiro. Ausência de eventos não significa consumo zero. */
export async function consumoIaLocal(inicio: Date, fim: Date): Promise<ConsumoIaLocal | null> {
  const [registro] = await db.$queryRaw<{ entradas: bigint; saidas: bigint; requisicoes: bigint; desde: Date | null }[]>`
    SELECT COALESCE(SUM((dados->>'tokensEntrada')::bigint), 0)::bigint AS entradas,
           COALESCE(SUM((dados->>'tokensSaida')::bigint), 0)::bigint AS saidas,
           COUNT(*) AS requisicoes,
           MIN("criadoEm") AS desde
      FROM auditoria
     WHERE entidade = ${ENTIDADE} AND acao = ${ACAO} AND "criadoEm" >= ${inicio} AND "criadoEm" < ${fim}
  `;
  if (!registro?.desde) return null;
  const tokensEntrada = Number(registro.entradas);
  const tokensSaida = Number(registro.saidas);
  const requisicoes = Number(registro.requisicoes);
  const totalTokens = tokensEntrada + tokensSaida;
  if (!Number.isSafeInteger(totalTokens) || !Number.isSafeInteger(requisicoes)) return null;
  return { totalTokens, tokensEntrada, tokensSaida, requisicoes, desde: registro.desde.toISOString() };
}

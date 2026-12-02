import { z } from "zod";
import { ehHomologacao } from "@/lib/ambiente";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import type { ConsumoAnthropic, ProvedorCusto } from "./custos-digitais-tipos";

const PROVEDOR = "Anthropic · APIs da organização";
const ENDPOINT_ANALYTICS = "https://api.anthropic.com/v1/organizations/analytics/";
const PRODUTOS_API = ["messages_api", "message_batches_api", "managed_agents_api"];
const ZERO = BigInt(0);
const FRACOES_POR_MICRO = BigInt(100);
const MEIO_MICRO = BigInt(50);

type EstadoSemDados = "sem_configuracao" | "indisponivel";

const zContagem = z.int().nonnegative();
const zPaginacao = z.object({
  data_refreshed_at: z.string().nullable(),
  has_more: z.boolean(),
  next_page: z.string().nullish(),
});
const zPaginaCustos = zPaginacao.extend({
  data: z.array(z.object({
    group: z.object({ model: z.string().min(1).max(180).nullish() }),
    cost: z.object({ currency: z.literal("USD"), amount: z.string().max(32), requests: zContagem.nullable() }),
  })),
});
const zPaginaConsumo = zPaginacao.extend({
  data: z.array(z.object({
    usage: z.object({
      total_tokens: zContagem,
      output_tokens: zContagem,
      requests: zContagem.nullable(),
    }).refine(usage => usage.output_tokens <= usage.total_tokens),
  })),
});

function semDados(estado: EstadoSemDados): ProvedorCusto {
  return { provedor: PROVEDOR, estado, moeda: null, totalMicros: null, linhas: [] };
}

async function lerAnalytics<T>(
  relatorio: "cost" | "usage",
  inicio: Date,
  fim: Date,
  esquema: { parse(valor: unknown): z.infer<typeof zPaginacao> & { data: T[] } },
): Promise<{ estado: "disponivel"; dados: T[] } | { estado: EstadoSemDados }> {
  const chave = process.env.ANTHROPIC_ADMIN_KEY?.trim();
  if (ehHomologacao() || quarentenaRestauracao() || !chave) return { estado: "sem_configuracao" };
  if (!(fim > inicio)) return { estado: "indisponivel" };

  try {
    const url = new URL(relatorio, ENDPOINT_ANALYTICS);
    url.searchParams.set("starting_at", inicio.toISOString());
    url.searchParams.set("ending_at", fim.toISOString());
    if (relatorio === "cost") url.searchParams.set("group_by[]", "model");
    url.searchParams.set("limit", "1000");
    for (const produto of PRODUTOS_API) url.searchParams.append("products[]", produto);

    const sinal = AbortSignal.timeout(8000);
    const cursores = new Set<string>();
    const dados: T[] = [];
    while (true) {
      const r = await fetch(url, {
        headers: { "x-api-key": chave, "anthropic-version": "2026-10-21", "anthropic-beta": "analytics-usage-cost-2026-08-24" },
        cache: "no-store", redirect: "error", signal: sinal,
      });
      if (!r.ok) return { estado: "indisponivel" };
      const pagina = esquema.parse(await r.json());
      if (pagina.data_refreshed_at === null) return { estado: "indisponivel" };
      dados.push(...pagina.data);

      if (!pagina.has_more) return { estado: "disponivel", dados };
      if (!pagina.next_page || cursores.has(pagina.next_page) || cursores.size >= 19) return { estado: "indisponivel" };
      cursores.add(pagina.next_page);
      url.searchParams.set("page", pagina.next_page);
    }
  } catch {
    return { estado: "indisponivel" };
  }
}

// O relatório informa centavos com até seis casas decimais. Some na unidade original antes de arredondar.
function fracaoDeCentavo(valor: string) {
  const partes = /^(-?)(\d+)(?:\.(\d{1,6}))?$/.exec(valor);
  if (!partes) throw new Error("Valor de custo inválido");
  const unidades = BigInt(partes[2] + (partes[3] ?? "").padEnd(6, "0"));
  return partes[1] ? -unidades : unidades;
}

function micros(valor: bigint) {
  const magnitude = valor < ZERO ? -valor : valor;
  const arredondado = (magnitude + MEIO_MICRO) / FRACOES_POR_MICRO;
  const convertido = Number(valor < ZERO ? -arredondado : arredondado);
  if (!Number.isSafeInteger(convertido)) throw new Error("Valor de custo fora do intervalo");
  return convertido;
}

/** Valores reportados pelo provedor após descontos e antes de créditos. */
export async function custosAnthropic(inicio: Date, fim: Date): Promise<ProvedorCusto> {
  const resposta = await lerAnalytics("cost", inicio, fim, zPaginaCustos);
  if (resposta.estado !== "disponivel") return semDados(resposta.estado);

  try {
    const linhas = new Map<string, { quantidade: number | null; valor: bigint }>();
    let total = ZERO;

    for (const { group, cost } of resposta.dados) {
      const nome = group.model ?? "Outras operações da API";
      const anterior = linhas.get(nome) ?? { quantidade: 0, valor: ZERO };
      const valor = fracaoDeCentavo(cost.amount);
      const quantidade = anterior.quantidade === null || cost.requests === null
        ? null
        : anterior.quantidade + cost.requests;
      if (quantidade !== null && !Number.isSafeInteger(quantidade)) return semDados("indisponivel");
      linhas.set(nome, { valor: anterior.valor + valor, quantidade });
      total += valor;
    }

    const detalhes = Array.from(linhas, ([nome, { quantidade, valor }]) => ({ nome, quantidade, custoMicros: micros(valor) }));
    detalhes.sort((a, b) => b.custoMicros - a.custoMicros || a.nome.localeCompare(b.nome));
    return { provedor: PROVEDOR, estado: "disponivel", moeda: "USD", totalMicros: micros(total), linhas: detalhes };
  } catch {
    return semDados("indisponivel");
  }
}

export async function consumoAnthropic(inicio: Date, fim: Date): Promise<ConsumoAnthropic> {
  const resposta = await lerAnalytics("usage", inicio, fim, zPaginaConsumo);
  const semConsumo = { totalTokens: null, tokensEntrada: null, tokensSaida: null, requisicoes: null };
  if (resposta.estado !== "disponivel") return { estado: resposta.estado, ...semConsumo };

  let totalTokens = 0;
  let tokensSaida = 0;
  let requisicoes: number | null = 0;
  for (const { usage } of resposta.dados) {
    totalTokens += usage.total_tokens;
    tokensSaida += usage.output_tokens;
    requisicoes = requisicoes === null || usage.requests === null ? null : requisicoes + usage.requests;
  }
  if (!Number.isSafeInteger(totalTokens) || !Number.isSafeInteger(tokensSaida) ||
      (requisicoes !== null && !Number.isSafeInteger(requisicoes))) {
    return { estado: "indisponivel", ...semConsumo };
  }

  return { estado: "disponivel", totalTokens, tokensEntrada: totalTokens - tokensSaida, tokensSaida, requisicoes };
}

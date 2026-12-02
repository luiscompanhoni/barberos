import { afterEach, describe, expect, it, vi } from "vitest";
import { consumoAnthropic, custosAnthropic } from "@/lib/financeiro/custos-anthropic";

const inicio = new Date("2026-11-01T03:00:00.000Z");
const fim = new Date("2026-11-25T22:00:00.000Z");

function item(model: string | null, amount: string, requests: number | null) {
  return { group: { model }, cost: { amount, requests, currency: "USD" } };
}

function pagina<T>(data: T[], next_page: string | null = null) {
  return { data, data_refreshed_at: "2026-11-25T20:00:00Z", has_more: next_page !== null, next_page };
}

function uso(total_tokens: number, output_tokens: number, requests: number | null) {
  return { usage: { total_tokens, output_tokens, requests, cache_read_input_tokens: 9 } };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("custos Anthropic", () => {
  it("distingue falta de chave de relatório da chave operacional", async () => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "chave-operacional-teste");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    expect(await custosAnthropic(inicio, fim)).toMatchObject({
      estado: "sem_configuracao", moeda: null, totalMicros: null, linhas: [],
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("soma as páginas e conserva a precisão do custo antes de arredondar para micros", async () => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "chave-analytics-teste");
    const chamadas: URL[] = [];
    const fetcher = vi.fn(async (requisicao: URL) => {
      const url = new URL(requisicao);
      chamadas.push(url);
      return Response.json(url.searchParams.has("page")
        ? pagina([item("claude-pequeno", "0.000049", 3), item(null, "0.004900", null)])
        : pagina([item("claude-maior", "41280.000000", 128), item("claude-pequeno", "0.000049", 1)], "p2"));
    });
    vi.stubGlobal("fetch", fetcher);

    expect(await custosAnthropic(inicio, fim)).toMatchObject({
      estado: "disponivel",
      moeda: "USD",
      totalMicros: 412_800_050,
      linhas: [
        { nome: "claude-maior", custoMicros: 412_800_000, quantidade: 128 },
        { nome: "Outras operações da API", custoMicros: 49, quantidade: null },
        { nome: "claude-pequeno", custoMicros: 1, quantidade: 4 },
      ],
    });
    expect(chamadas[0].origin + chamadas[0].pathname).toBe("https://api.anthropic.com/v1/organizations/analytics/cost");
    expect(chamadas[0].searchParams.get("starting_at")).toBe(inicio.toISOString());
    expect(chamadas[0].searchParams.get("ending_at")).toBe(fim.toISOString());
    expect(chamadas[0].searchParams.getAll("group_by[]")).toEqual(["model"]);
    expect(chamadas[0].searchParams.getAll("products[]")).toEqual(["messages_api", "message_batches_api", "managed_agents_api"]);
    expect(chamadas[1].searchParams.get("page")).toBe("p2");
    expect(fetcher).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({
      cache: "no-store", redirect: "error", signal: expect.any(AbortSignal),
      headers: {
        "x-api-key": "chave-analytics-teste",
        "anthropic-version": "2026-10-21",
        "anthropic-beta": "analytics-usage-cost-2026-08-24",
      },
    }));
  });

  it("mostra zero quando o relatório válido está vazio e indisponível quando o provedor falha", async () => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "chave-analytics-teste");
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json(pagina([])))
      .mockResolvedValueOnce(Response.json({ ...pagina([]), data_refreshed_at: null }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetcher);

    expect(await custosAnthropic(inicio, fim)).toMatchObject({
      estado: "disponivel", moeda: "USD", totalMicros: 0, linhas: [],
    });
    const indisponivel = { estado: "indisponivel", moeda: null, totalMicros: null, linhas: [] };
    expect(await custosAnthropic(inicio, fim)).toMatchObject(indisponivel);
    expect(await custosAnthropic(inicio, fim)).toMatchObject(indisponivel);
  });

  it("descarta um total parcial se a API repetir o cursor", async () => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "chave-analytics-teste");
    const fetcher = vi.fn(async () => Response.json(pagina([item("claude", "500.000000", 1)], "repetido")));
    vi.stubGlobal("fetch", fetcher);

    expect(await custosAnthropic(inicio, fim)).toMatchObject({
      estado: "indisponivel", moeda: null, totalMicros: null, linhas: [],
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("consumo Anthropic", () => {
  it("agrega as contagens oficiais sem contar tokens de cache em duplicidade", async () => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "chave-analytics-teste");
    const chamadas: URL[] = [];
    const fetcher = vi.fn(async (requisicao: URL) => {
      const url = new URL(requisicao);
      chamadas.push(url);
      return Response.json(url.searchParams.has("page") ? pagina([uso(22, 10, 2)]) : pagina([uso(98, 40, 3)], "p2"));
    });
    vi.stubGlobal("fetch", fetcher);

    expect(await consumoAnthropic(inicio, fim)).toEqual({
      estado: "disponivel", totalTokens: 120, tokensEntrada: 70, tokensSaida: 50, requisicoes: 5,
    });
    expect(chamadas[0].origin + chamadas[0].pathname).toBe("https://api.anthropic.com/v1/organizations/analytics/usage");
    expect(chamadas[0].searchParams.get("starting_at")).toBe(inicio.toISOString());
    expect(chamadas[0].searchParams.get("ending_at")).toBe(fim.toISOString());
    expect(chamadas[0].searchParams.getAll("products[]")).toEqual(["messages_api", "message_batches_api", "managed_agents_api"]);
    expect(chamadas[1].searchParams.get("page")).toBe("p2");
  });

  it("mantém custo disponível quando o relatório independente de uso falha", async () => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "chave-analytics-teste");
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => url.pathname.endsWith("/cost")
      ? Response.json(pagina([item("claude", "200.000000", 1)]))
      : new Response(null, { status: 503 })));
    const [custo, consumo] = await Promise.all([custosAnthropic(inicio, fim), consumoAnthropic(inicio, fim)]);

    expect(custo).toMatchObject({ estado: "disponivel", totalMicros: 2_000_000 });
    expect(consumo).toEqual({
      estado: "indisponivel", totalTokens: null, tokensEntrada: null, tokensSaida: null, requisicoes: null,
    });
  });

  it("preserva a ausência da contagem de requisições sem descartar tokens válidos", async () => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "chave-analytics-teste");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(pagina([uso(30, 10, null)]))));

    expect(await consumoAnthropic(inicio, fim)).toEqual({
      estado: "disponivel", totalTokens: 30, tokensEntrada: 20, tokensSaida: 10, requisicoes: null,
    });
  });

  it.each([
    ["AMBIENTE", "homologacao"],
    ["BARBEROS_QUARENTENA_RESTAURACAO", "true"],
    ["ANTHROPIC_ADMIN_KEY", ""],
  ])("bloqueia consultas de custo e consumo com %s=%s", async (variavel, valor) => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "chave-analytics-teste");
    vi.stubEnv(variavel, valor);
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    expect(await consumoAnthropic(inicio, fim)).toEqual({
      estado: "sem_configuracao", totalTokens: null, tokensEntrada: null, tokensSaida: null, requisicoes: null,
    });
    expect(await custosAnthropic(inicio, fim)).toMatchObject({ estado: "sem_configuracao", totalMicros: null });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("bloqueia consultas sem intervalo ou com intervalo inválido", async () => {
    vi.stubEnv("ANTHROPIC_ADMIN_KEY", "chave-analytics-teste");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    expect(await consumoAnthropic(inicio, inicio)).toMatchObject({ estado: "indisponivel", totalTokens: null });
    expect(await custosAnthropic(fim, inicio)).toMatchObject({ estado: "indisponivel", totalMicros: null });
    expect(await consumoAnthropic(new Date("inválida"), fim)).toMatchObject({ estado: "indisponivel", totalTokens: null });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ direct: vi.fn(), principal: vi.fn() }));
vi.mock("@/lib/whatsapp/direct", () => ({ configuracaoWhatsAppDirect: m.direct }));
vi.mock("@/lib/whatsapp/oficial", () => ({ credenciaisOficial: m.principal }));
import { custosMeta } from "@/lib/financeiro/custos-meta";

const inicio = new Date("2026-11-01T03:00:00Z");
const fim = new Date("2026-12-01T03:00:00Z");
const ponto = (pricing_category: string, pricing_type: string, cost: number, volume: number) => ({ pricing_category, pricing_type, cost, volume });
const dados = (...data_points: ReturnType<typeof ponto>[]) => ({ data: [{ data_points }] });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("WHATSAPP_API_VERSION", "v23.0");
  vi.stubEnv("AMBIENTE", "producao");
  vi.stubEnv("BARBEROS_QUARENTENA_RESTAURACAO", "false");
  m.direct.mockReturnValue(null);
  m.principal.mockResolvedValue(null);
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("relatório de cobrança da Meta por WABA", () => {
  it("consulta a mesma conta uma só vez, mantém a moeda da Meta e preserva quatro casas do custo", async () => {
    m.direct.mockReturnValue({ wabaId: "456", token: "direct-fixture" });
    m.principal.mockResolvedValue({ wabaId: "456", token: "principal-fixture" });
    const rede = vi.fn(async (url: URL) => Response.json(url.pathname.endsWith("pricing_analytics") ? dados(
      ponto("MARKETING", "REGULAR", 2.5736, 8), ponto("AUTHENTICATION", "REGULAR", 0.07, 2),
      ponto("SERVICE", "FREE_CUSTOMER_SERVICE", 0, 3), ponto("SERVICE", "FREE_CUSTOMER_SERVICE", 0, 6),
    ) : { currency: "BRL" }));
    vi.stubGlobal("fetch", rede);

    await expect(custosMeta(inicio, fim)).resolves.toEqual([{ provedor: "WhatsApp oficial · Meta", estado: "disponivel",
      moeda: "BRL", totalMicros: 2643600, linhas: [
        { nome: "Marketing", quantidade: 8, custoMicros: 2573600 }, { nome: "Autenticação", quantidade: 2, custoMicros: 70000 },
        { nome: "Atendimento gratuito", quantidade: 9, custoMicros: 0 },
      ],
    }]);
    expect(rede).toHaveBeenCalledTimes(2);
    const url = rede.mock.calls[1][0];
    expect(url.searchParams.get("start")).toBe(String(+inicio / 1000));
    expect(url.searchParams.get("end")).toBe(String(+fim / 1000));
  });

  it("separa contas em moedas diferentes e confirma zero quando a Meta devolve lista vazia", async () => {
    m.direct.mockReturnValue({ wabaId: "456", token: "direct-fixture" });
    m.principal.mockResolvedValue({ wabaId: "789", token: "principal-fixture" });
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
      if (url.pathname.endsWith("pricing_analytics")) return Response.json({ data: [] });
      return Response.json({ currency: url.pathname.endsWith("456") ? "USD" : "BRL" });
    }));
    await expect(custosMeta(inicio, fim)).resolves.toMatchObject([
      { estado: "disponivel", moeda: "USD", totalMicros: 0 }, { estado: "disponivel", moeda: "BRL", totalMicros: 0 },
    ]);
  });

  it("mostra indisponível se a conta omite a moeda, sem usar uma tarifa presumida", async () => {
    m.principal.mockResolvedValue({ wabaId: "456", token: "principal-fixture" });
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => Response.json(url.pathname.endsWith("pricing_analytics")
      ? dados(ponto("MARKETING", "REGULAR", 1, 3)) : {})));
    await expect(custosMeta(inicio, fim)).resolves.toMatchObject([{ estado: "indisponivel", moeda: null, totalMicros: null }]);
  });

  it("não consulta custos reais na cópia restaurada", async () => {
    vi.stubEnv("BARBEROS_QUARENTENA_RESTAURACAO", "true");
    const rede = vi.fn();
    vi.stubGlobal("fetch", rede);
    await expect(custosMeta(inicio, fim)).resolves.toMatchObject([{ estado: "sem_configuracao", totalMicros: null }]);
    expect(rede).not.toHaveBeenCalled();
    expect(m.principal).not.toHaveBeenCalled();
  });
});

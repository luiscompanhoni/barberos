import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  usuario: vi.fn(), permissao: vi.fn(), meta: vi.fn(), anthropic: vi.fn(), consumo: vi.fn(), local: vi.fn(), listar: vi.fn(),
}));
vi.mock("@/lib/auth/sessao", () => ({ GESTAO: ["DONO", "GERENTE"], exigirSessao: m.usuario }));
vi.mock("@/lib/auth/permissoes", () => ({ exigirPermissao: m.permissao }));
vi.mock("@/lib/agenda/carregar", () => ({ configuracao: async () => ({ fuso: "America/Sao_Paulo" }) }));
vi.mock("@/lib/db", () => ({ db: { despesa: { findMany: m.listar } } }));
vi.mock("@/lib/financeiro/custos-meta", () => ({ custosMeta: m.meta }));
vi.mock("@/lib/financeiro/custos-anthropic", () => ({ custosAnthropic: m.anthropic, consumoAnthropic: m.consumo }));
vi.mock("@/lib/financeiro/consumo-ia-local", () => ({ consumoIaLocal: m.local }));
import { GET } from "@/app/api/financeiro/custos-digitais/route";
import { ErroNegocio } from "@/lib/erros";
import { painelCustosDigitais } from "@/lib/financeiro/custos-digitais";

const url = "https://painel.exemplo.com/api/financeiro/custos-digitais";
const agora = Date.parse("2026-11-25T15:00:00Z");
const inicio = new Date("2026-11-01T03:00:00Z");
const consumoLocal = { totalTokens: 32, tokensEntrada: 24, tokensSaida: 8, requisicoes: 3, desde: "2026-11-25T14:00:00.000Z" };

beforeEach(() => {
  vi.resetAllMocks();
  m.usuario.mockResolvedValue({ usuarioId: "dono", papel: "DONO" });
  m.meta.mockResolvedValue([{ provedor: "Meta", estado: "disponivel", moeda: "BRL", totalMicros: 1234567, linhas: [] }]);
  m.anthropic.mockResolvedValue({ provedor: "Anthropic", estado: "sem_configuracao", moeda: null, totalMicros: null, linhas: [] });
  m.consumo.mockResolvedValue({ estado: "sem_configuracao", totalTokens: null, tokensEntrada: null, tokensSaida: null, requisicoes: null });
  m.local.mockResolvedValue(consumoLocal);
  m.listar.mockResolvedValue([]);
});

describe("controle de gastos digitais", () => {
  it("preserva a moeda dos provedores e soma só as despesas registradas no mês selecionado", async () => {
    m.listar.mockResolvedValue([
      { id: "fatura1", valorCentavos: 4000, status: "PAGA", vencimento: new Date("2026-11-01") },
      { id: "fatura2", valorCentavos: 300, status: "PENDENTE", vencimento: new Date("2026-11-30") },
    ]);
    m.anthropic.mockResolvedValue({ provedor: "Anthropic", estado: "disponivel", moeda: "USD", totalMicros: 1000000, linhas: [] });
    const dados = await painelCustosDigitais("2026-11", agora);
    expect(dados.provedores.map(p => [p.moeda, p.totalMicros])).toEqual([["BRL", 1234567], ["USD", 1000000]]);
    expect(dados).toMatchObject({
      totalPagoCentavos: 4000, totalPendenteCentavos: 300,
      despesas: [{ vencimento: "2026-11-01" }, { vencimento: "2026-11-30" }],
    });
    expect(m.meta).toHaveBeenCalledWith(inicio, new Date(agora));
    expect(m.listar.mock.calls[0][0].where).toMatchObject({
      categoria: { in: ["META_MENSAGENS", "APIS"] },
      vencimento: { gte: new Date("2026-11-01"), lt: new Date("2026-12-01") },
    });
  });

  it("preserva as contagens local e oficial sem somar a mesma chamada duas vezes", async () => {
    const oficial = { estado: "disponivel", totalTokens: 120, tokensEntrada: 95, tokensSaida: 25, requisicoes: 10 };
    m.consumo.mockResolvedValue(oficial);
    const dados = await painelCustosDigitais("2026-11", agora);
    expect(dados).toMatchObject({ consumoLocal, consumoAnthropic: oficial });
    expect(m.local).toHaveBeenCalledWith(inicio, new Date(agora));
    expect(m.consumo).toHaveBeenCalledWith(inicio, new Date(agora));
  });

  it("permite ver as contagens registradas mesmo sem acesso ao relatório da Anthropic", async () => {
    const dados = await painelCustosDigitais("2026-11", agora);
    expect(dados).toMatchObject({ consumoLocal, consumoAnthropic: { estado: "sem_configuracao", totalTokens: null } });
  });

  it("valida a permissão financeira antes de consultar consumo e gastos", async () => {
    m.permissao.mockRejectedValue(new ErroNegocio("Sem acesso", 403));
    expect((await GET(new Request(url + "?mes=2026-11"))).status).toBe(403);
    expect(m.usuario).toHaveBeenCalledWith(["DONO", "GERENTE"]);
    expect(m.meta).not.toHaveBeenCalled();
    expect(m.local).not.toHaveBeenCalled();
  });
});

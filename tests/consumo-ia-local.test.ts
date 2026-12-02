import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modeloAnthropic } from "@/lib/bot/agente";
import { consumoIaLocal, registrarConsumoIaLocal } from "@/lib/financeiro/consumo-ia-local";

const m = vi.hoisted(() => ({ resposta: vi.fn(), salvar: vi.fn(), consultar: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { beta = { messages: { create: m.resposta } }; } }));
vi.mock("@/lib/db", () => ({ db: { auditoria: { createMany: m.salvar }, $queryRaw: m.consultar } }));

const resposta = {
  id: "msg_teste",
  content: [{ type: "text", text: "Texto de teste que não deve ser gravado" }],
  usage: { input_tokens: 14, cache_creation_input_tokens: 40, cache_read_input_tokens: 100, output_tokens: 12 },
};
const params = { model: "modelo-teste", max_tokens: 100, messages: [] };
const inicio = new Date("2026-11-01T03:00:00.000Z");
const fim = new Date("2026-12-01T03:00:00.000Z");

beforeEach(() => {
  vi.resetAllMocks();
  m.resposta.mockResolvedValue(resposta);
});
afterEach(() => vi.restoreAllMocks());

describe("consumo de IA contabilizado no BarberOS", () => {
  it("registra os tokens da resposta real com o cache e uma chave segura de deduplicação", async () => {
    expect(await modeloAnthropic.criar(params)).toBe(resposta);
    expect(m.salvar).toHaveBeenCalledWith({ skipDuplicates: true, data: {
      id: expect.stringMatching(/^consumo_api_ia:[a-f0-9]{64}$/), acao: "consumo_api_ia.registrado", entidade: "consumo_api_ia", entidadeId: "anthropic",
      dados: { tokensEntrada: 154, tokensSaida: 12 },
    } });
    await registrarConsumoIaLocal(resposta);
    expect(m.salvar.mock.calls[1]).toEqual(m.salvar.mock.calls[0]);
  });

  it("preserva a resposta do modelo se o registro falhar e evita expor o erro original", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.salvar.mockRejectedValueOnce(new Error("detalhe interno do banco"));
    expect(await modeloAnthropic.criar(params)).toBe(resposta);
    expect(aviso).toHaveBeenCalledWith("[consumo-api] Falha ao registrar o uso da Anthropic.");
  });

  it("não grava consumo sem contagens válidas do provedor", async () => {
    await registrarConsumoIaLocal({ ...resposta, usage: { ...resposta.usage, input_tokens: NaN } });
    expect(m.salvar).not.toHaveBeenCalled();
  });

  it("exibe o primeiro registro do período e distingue ausência de medição de zero", async () => {
    const desde = new Date("2026-11-03T13:00:00.000Z");
    m.consultar.mockResolvedValueOnce([{ entradas: BigInt(800), saidas: BigInt(50), requisicoes: BigInt(2), desde }]);
    expect(await consumoIaLocal(inicio, fim)).toEqual({ totalTokens: 850, tokensEntrada: 800, tokensSaida: 50, requisicoes: 2, desde: desde.toISOString() });
    expect(m.consultar).toHaveBeenCalledWith(expect.any(Array), "consumo_api_ia", "consumo_api_ia.registrado", inicio, fim);
    m.consultar.mockResolvedValueOnce([{ entradas: BigInt(0), saidas: BigInt(0), requisicoes: BigInt(0), desde: null }]);
    expect(await consumoIaLocal(inicio, fim)).toBeNull();
  });
});

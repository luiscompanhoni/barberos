import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ assinaturas: vi.fn(), cobrancas: vi.fn(), sincronizar: vi.fn(), quarentena: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { assinatura: { findMany: m.assinaturas }, cobranca: { findMany: m.cobrancas } } }));
vi.mock("@/lib/agenda/carregar", () => ({ configuracao: async () => ({ fuso: "America/Sao_Paulo" }) }));
vi.mock("@/lib/pagamentos/gateway", () => ({ gateway: vi.fn() }));
vi.mock("@/lib/pagamentos/pagarme", () => ({ PREFIXO_PIX: "pixrec_" }));
vi.mock("@/lib/whatsapp/conversas", () => ({ notificarEmSegundoPlano: vi.fn() }));
vi.mock("@/lib/assinaturas/cobrancas", () => ({ linkAbsoluto: vi.fn(), sincronizarAssinatura: m.sincronizar, sincronizarCobranca: vi.fn() }));
vi.mock("@/lib/assinaturas/cartao-pix", () => ({ gerarPixDoMes: vi.fn() }));
vi.mock("@/lib/agenda/antecipado", () => ({ sincronizarAntecipadosPendentes: vi.fn() }));
vi.mock("@/lib/links/servico", () => ({ sincronizarLinksPendentes: vi.fn() }));
vi.mock("@/lib/assinaturas/retencao-rotina", () => ({ encerrarCancelados: vi.fn(), reativarPausas: vi.fn() }));
vi.mock("@/lib/assinaturas/cobranca-automatica-rotina", () => ({ processarCobrancasAutomaticas: vi.fn() }));
vi.mock("@/lib/pagamentos/webhook-entrada", () => ({ recuperarWebhooksPagamento: vi.fn() }));
vi.mock("@/lib/recuperacao/quarentena", () => ({ quarentenaRestauracao: m.quarentena }));
vi.mock("@/lib/pagamentos/bloqueio-cobranca", () => ({ cobrancasReaisBloqueadas: vi.fn() }));
vi.mock("@/lib/assinaturas/registro-manual", () => ({ marcarCiclosManuaisVencidos: vi.fn() }));

import { agendarRotina, marcarVencidas, sincronizarCelcash } from "@/lib/assinaturas/rotina";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AMBIENTE", "producao");
  m.quarentena.mockReturnValue(false);
  m.assinaturas.mockResolvedValue([{ id: "a" }, { id: "b" }]);
  m.cobrancas.mockResolvedValue([]);
  m.sincronizar.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, "rotinaPagamentos");
});

describe("rotina de conciliação Celcash", () => {
  it("consulta só contratos nativos não cancelados e compartilha a execução concorrente", async () => {
    const primeira = sincronizarCelcash();
    expect(sincronizarCelcash()).toBe(primeira);
    expect(await primeira).toBe(2);
    expect(m.assinaturas).toHaveBeenCalledTimes(1);
    expect(m.assinaturas).toHaveBeenCalledWith({ where: { gatewayId: { startsWith: "celsub_" }, status: { not: "CANCELADA" } }, select: { id: true } });
    expect(m.sincronizar.mock.calls).toEqual([["a"], ["b"]]);
    expect(await sincronizarCelcash()).toBe(2);
  });
  it("registra falhas sem impedir o próximo assinante", async () => {
    m.sincronizar.mockRejectedValueOnce(new Error("falha"));
    expect(await sincronizarCelcash()).toBe(1);
    expect(m.sincronizar).toHaveBeenCalledTimes(2);
  });
  it("não consulta o provedor em homologação ou quarentena", async () => {
    vi.stubEnv("AMBIENTE", "homologacao");
    expect(await sincronizarCelcash()).toBe(0);
    vi.stubEnv("AMBIENTE", "producao");
    m.quarentena.mockReturnValue(true);
    expect(await sincronizarCelcash()).toBe(0);
    expect(m.assinaturas).not.toHaveBeenCalled();
  });
  it("não infere vencimento local das parcelas Celcash", async () => {
    await marcarVencidas();
    expect(m.cobrancas).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ NOT: { gatewayId: { startsWith: "celtx_" } } }),
    }));
  });
  it("agenda Celcash separadamente a cada 15 minutos sem repetir a inicialização", () => {
    vi.useFakeTimers();
    const interval = vi.spyOn(globalThis, "setInterval");
    agendarRotina();
    agendarRotina();
    expect(interval.mock.calls.map(c => c[1])).toEqual([60 * 60_000, 15 * 60_000]);
    vi.clearAllTimers();
  });
});

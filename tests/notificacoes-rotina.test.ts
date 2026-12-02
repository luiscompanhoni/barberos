import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ gerar: vi.fn(), enviar: vi.fn(), abandonos: vi.fn(), quarentena: vi.fn(() => false) }));
vi.mock("@/lib/notificacoes/geracao", () => ({ gerarNotificacoes: m.gerar }));
vi.mock("@/lib/notificacoes/envio", () => ({ processarPush: m.enviar }));
vi.mock("@/lib/jogos/jornada-roleta-rotina", () => ({ registrarAbandonosRoleta: m.abandonos }));
vi.mock("@/lib/recuperacao/quarentena", () => ({ quarentenaRestauracao: m.quarentena }));
import { rodarAutomacoes } from "@/lib/automacoes/rotina";
beforeEach(() => { vi.clearAllMocks(); m.quarentena.mockReturnValue(false); m.abandonos.mockResolvedValue(0); vi.stubEnv("WHATSAPP_SOMENTE_ATENDIMENTO", "false"); vi.stubEnv("WHATSAPP_LOTE_CAMPANHA_AUTORIZADO", ""); });
afterEach(() => vi.unstubAllEnvs());
it("quarentena de restauração continua bloqueando também o aplicativo", async () => {
  m.quarentena.mockReturnValue(true);
  await rodarAutomacoes();
  expect(m.gerar).not.toHaveBeenCalled(); expect(m.enviar).not.toHaveBeenCalled();
});
it("modo somente atendimento do Leonel mantém push e não abre as outras rotinas do WhatsApp", async () => {
  vi.stubEnv("WHATSAPP_SOMENTE_ATENDIMENTO", "true");
  await rodarAutomacoes();
  expect(m.gerar).toHaveBeenCalledOnce(); expect(m.enviar).toHaveBeenCalledOnce();
  expect(m.abandonos).not.toHaveBeenCalled();
});

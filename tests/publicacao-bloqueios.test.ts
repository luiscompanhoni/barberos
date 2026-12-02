import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  piloto: vi.fn(), transporte: vi.fn(), configuracao: vi.fn(), assinaturas: vi.fn(),
  entrada: vi.fn(), entrevista: vi.fn(), mensagem: vi.fn(), modelo: vi.fn(),
  gerarAvisos: vi.fn(), enviarAvisos: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: {
  assinatura: { findMany: mocks.assinaturas },
  storiesVisita: { deleteMany: async () => ({ count: 0 }) },
  $transaction: vi.fn(),
} }));
vi.mock("@/lib/whatsapp/piloto", () => ({ reservarEnvioPiloto: mocks.piloto, estadoPiloto: mocks.piloto }));
vi.mock("@/lib/whatsapp/evolution", () => ({ enviarTextoEvolution: mocks.transporte }));
vi.mock("@/lib/whatsapp/conversas", () => ({ registrarEntrada: mocks.entrada, enviarNaConversa: mocks.mensagem, notificarEmSegundoPlano: vi.fn() }));
vi.mock("@/lib/bot/entrevistas", () => ({ processarBotEntrevista: mocks.entrevista, registroSeguroEntrevista: (s: string) => s, contemConviteEntrevista: () => false, comandoReservadoEntrevista: () => false }));
vi.mock("@/lib/bot/agente", () => ({ executarTurno: mocks.modelo }));
vi.mock("@/lib/agenda/carregar", () => ({ configuracao: mocks.configuracao }));
vi.mock("@/lib/notificacoes/geracao", () => ({ gerarNotificacoes: mocks.gerarAvisos }));
vi.mock("@/lib/notificacoes/envio", () => ({ processarPush: mocks.enviarAvisos }));

import { enviarCodigoAcesso, enviarTemplate, enviarTexto } from "@/lib/whatsapp/canal";
import { receberMensagem } from "@/lib/bot/processar";
import { canalConviteAtivo } from "@/lib/convites/canal";
import { gerarPixDoProximoMes } from "@/lib/assinaturas/rotina";
import { agendarAutomacoes, rodarAutomacoes } from "@/lib/automacoes/rotina";

const telefone = "5547999990000";
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AMBIENTE", "producao");
  vi.stubEnv("WHATSAPP_PROVIDER", "evolution");
  vi.stubEnv("WHATSAPP_ENVIOS_BLOQUEADOS", "true");
  vi.stubEnv("WHATSAPP_PILOTO_ENTREVISTAS_HABILITADO", "true");
  vi.stubEnv("PAGAMENTOS_EMISSAO_AUTOMATICA_PIX_ATIVA", "false");
  mocks.piloto.mockResolvedValue({ ativo: true, telefone, expiraEm: new Date(Date.now() + 60_000), enviados: 0, versao: 1 });
  mocks.transporte.mockResolvedValue({ wamid: "fixture" });
  mocks.entrada.mockResolvedValue({ id: "conversa", telefone, estado: "BOT" });
  mocks.configuracao.mockResolvedValue({ fuso: "America/Sao_Paulo" });
  mocks.assinaturas.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

describe("publicação com envios e gastos desativados", () => {
  it("não envia mensagens nem templates mesmo com piloto ativo e número autorizado", async () => {
    await expect(enviarTexto(telefone, "teste", 0, "ENTREVISTA_PILOTO")).rejects.toThrow("bloqueados");
    await expect(enviarTemplate(telefone, { nome: "teste", parametros: [] })).rejects.toThrow("bloqueados");
    expect(mocks.piloto).not.toHaveBeenCalled();
    expect(mocks.transporte).not.toHaveBeenCalled();
  });
  it("não envia convite com prévia enquanto a publicação bloqueia envios", async () => {
    await expect(enviarTexto(telefone, "https://black.example", 0, "CONVITE_APP", true)).rejects.toThrow("bloqueados");
    expect(mocks.piloto).not.toHaveBeenCalled();
    expect(mocks.transporte).not.toHaveBeenCalled();
  });
  it("preserva código de acesso solicitado sem permitir conteúdo arbitrário", async () => {
    await enviarCodigoAcesso(telefone, "123456");
    expect(mocks.transporte).toHaveBeenCalledTimes(1);
    await expect(enviarCodigoAcesso(telefone, "oferta")).rejects.toThrow("inválido");
    expect(mocks.transporte).toHaveBeenCalledTimes(1);
  });
  it("permite atendimento e código solicitado sem abrir convites, campanhas ou rotinas", async () => {
    vi.stubEnv("WHATSAPP_ENVIOS_BLOQUEADOS", "false");
    vi.stubEnv("WHATSAPP_SOMENTE_ATENDIMENTO", "true");
    for (const origem of ["PADRAO", "CONVITE_APP", "CAMPANHA", "PAGAMENTO_CONFIRMADO"]) {
      await expect(enviarTexto(telefone, "teste", 0, origem)).rejects.toThrow("somente para atendimento");
    }
    await expect(enviarTemplate(telefone, { nome: "teste", parametros: [] })).rejects.toThrow("somente para atendimento");
    expect(await canalConviteAtivo()).toBe(false);
    expect(Object.values(await rodarAutomacoes()).every(total => total === 0)).toBe(true);
    expect(mocks.transporte).not.toHaveBeenCalled();
    expect(mocks.configuracao).not.toHaveBeenCalled();
    await enviarTexto(telefone, "resposta solicitada", 0, "ATENDIMENTO");
    await enviarCodigoAcesso(telefone, "123456");
    expect(mocks.transporte).toHaveBeenCalledTimes(2);
  });
  it("persiste PARAR mas não processa entrevista, envia ou chama IA", async () => {
    await receberMensagem({ telefone, texto: "PARAR" });
    expect(mocks.entrada).toHaveBeenCalledWith(expect.objectContaining({ telefone, optOut: true }));
    expect(mocks.piloto).not.toHaveBeenCalled();
    expect(mocks.entrevista).not.toHaveBeenCalled();
    expect(mocks.mensagem).not.toHaveBeenCalled();
    expect(mocks.modelo).not.toHaveBeenCalled();
  });
  it("não consulta clientes para emitir Pix automaticamente", async () => {
    expect(await gerarPixDoProximoMes()).toBe(0);
    expect(mocks.configuracao).not.toHaveBeenCalled();
    expect(mocks.assinaturas).not.toHaveBeenCalled();
  });
  it("não processa WhatsApp nem checklist enquanto envios estão bloqueados e mantém o canal do aplicativo", async () => {
    vi.useFakeTimers();
    try {
      expect(Object.values(await rodarAutomacoes()).every((x) => x === 0)).toBe(true);
      agendarAutomacoes();
      await vi.advanceTimersByTimeAsync(46_000);
      expect(mocks.configuracao).not.toHaveBeenCalled();
      expect(mocks.transporte).not.toHaveBeenCalled();
      expect(mocks.gerarAvisos).toHaveBeenCalled();
      expect(mocks.enviarAvisos).toHaveBeenCalled();
    } finally {
      delete (globalThis as { rotinaAutomacoes?: boolean }).rotinaAutomacoes;
      vi.useRealTimers();
    }
  });
  it("quando a flag de emissão não está configurada preserva a rotina legada", async () => {
    vi.stubEnv("PAGAMENTOS_EMISSAO_AUTOMATICA_PIX_ATIVA", "");
    expect(await gerarPixDoProximoMes()).toBe(0);
    expect(mocks.configuracao).toHaveBeenCalledTimes(1);
    expect(mocks.assinaturas).toHaveBeenCalledTimes(1);
  });
});

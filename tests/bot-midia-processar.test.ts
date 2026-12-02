import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ encaminhar: vi.fn(), entrada: vi.fn(), enviar: vi.fn(), modelo: vi.fn(), midia: vi.fn(), cfg: vi.fn(), piloto: vi.fn(), sessao: vi.fn(), estado: vi.fn(), update: vi.fn(), transicao: vi.fn(), nota: vi.fn(), mensagens: vi.fn(), cliente: vi.fn(), alterarMensagem: vi.fn(), preferencia: vi.fn(), ultimaEntrada: vi.fn() }));
const roleta = vi.hoisted(() => vi.fn());
vi.mock("@/lib/jogos/jornada-roleta", () => ({ registrarEntradaJornadaRoleta: roleta }));
vi.mock("@/lib/whatsapp/conversas", () => ({ registrarEntrada: m.entrada, enviarNaConversa: m.enviar, encaminharEntradaBloqueada: m.encaminhar }));
vi.mock("@/lib/bot/agente", () => ({ executarTurno: m.modelo }));
vi.mock("@/lib/bot/multimodal", async (original) => ({ ...await original<typeof import("@/lib/bot/multimodal")>(), prepararMidia: m.midia }));
vi.mock("@/lib/agenda/carregar", () => ({ configuracao: m.cfg }));
vi.mock("@/lib/whatsapp/piloto", () => ({ estadoPiloto: m.piloto }));
vi.mock("@/lib/eventos", () => ({ publicar: vi.fn() }));
vi.mock("@/lib/whatsapp/preferencia", () => ({ travarPreferencia: vi.fn(), atualizarPreferencia: m.preferencia }));
vi.mock("@/lib/db", () => ({ db: {
  entrevistaRecrutamento: { findUnique: m.sessao }, conversa: { update: m.update, findUnique: m.estado },
  mensagem: { create: m.nota, findMany: m.mensagens, updateMany: m.alterarMensagem }, cliente: { findUnique: m.cliente },
  $transaction: async (fn: (tx: object) => unknown) => fn({
    conversa: { updateMany: m.transicao }, mensagem: { findFirst: m.ultimaEntrada, create: m.nota },
  }),
} }));
vi.mock("@/lib/bot/entrevistas", () => ({ processarBotEntrevista: vi.fn(), registroSeguroEntrevista: (s: string) => s, contemConviteEntrevista: () => false, comandoReservadoEntrevista: () => false }));
import { receberMensagem } from "@/lib/bot/processar";
const entrada = { telefone: "5547999990000", waId: "5547999990000", texto: null, wamid: "m1", midia: { provedor: "evolution" as const, tipo: "figurinha" as const, id: "m1" } };
const verificarEquipe = vi.hoisted(() => vi.fn());
vi.mock("@/lib/whatsapp/teste-equipe", () => ({
  testeIndividualConfigurado: () => false,
  destinatarioTesteEquipe: verificarEquipe,
  testeEquipeAtivo: () => process.env.WHATSAPP_ATENDIMENTO_TESTE_EQUIPE === "true",
}));

beforeEach(() => {
  vi.clearAllMocks();
  roleta.mockResolvedValue(null);
  verificarEquipe.mockResolvedValue(false);
  vi.stubEnv("WHATSAPP_ATENDIMENTO_TESTE_EQUIPE", "false");
  for (const flag of ["WHATSAPP_ENVIOS_BLOQUEADOS", "WHATSAPP_PILOTO_ENTREVISTAS_HABILITADO", "WHATSAPP_ATENDIMENTO_APOS_PILOTO", "RECRUTAMENTO_ENTREVISTAS_WHATSAPP_ATIVO"]) vi.stubEnv(flag, "false");
  vi.stubEnv("WHATSAPP_ATENDIMENTO_IA_PAGA", "true");
  m.piloto.mockResolvedValue(null); m.sessao.mockResolvedValue(null); m.cliente.mockResolvedValue(null); m.mensagens.mockResolvedValue([]);
  m.enviar.mockResolvedValue({ ok: true });
  m.estado.mockResolvedValue({ estado: "BOT" });
  m.update.mockImplementation(async (q: { data: { estado?: string } }) => {
    if (q.data.estado) m.estado.mockResolvedValue({ estado: q.data.estado });
  });
  m.ultimaEntrada.mockResolvedValue({ wamid: "m1", criadoEm: new Date(), id: "entrada" });
  m.transicao.mockImplementation(async () => { m.estado.mockResolvedValue({ estado: "HUMANO" }); return { count: 1 }; });
  m.entrada.mockResolvedValue({ id: "c1", telefone: entrada.telefone, estado: "BOT", sessao: null });
  m.cfg.mockResolvedValue({ botAtivo: true, fuso: "America/Sao_Paulo", janelaAgendamentoDias: 30, prazoCancelamentoMin: 60 });
  m.midia.mockResolvedValue({ texto: "[figurinha]", imagem: { tipo: "image/jpeg", base64: "BASE64_PRIVADO_TESTE" } });
  m.modelo.mockResolvedValue({ resposta: "Valeu!", ferramentas: [], historico: [{ role: "user", content: [{ type: "image", source: { data: "BASE64_PRIVADO_TESTE" } }] }] });
});
afterEach(() => vi.unstubAllEnvs());

describe("gates da entrada multimodal", () => {
  it("teste restrito responde à equipe com bloqueio geral, e encaminha cliente externo sem resposta automática", async () => {
    vi.stubEnv("WHATSAPP_ATENDIMENTO_TESTE_EQUIPE", "true");
    vi.stubEnv("WHATSAPP_ENVIOS_BLOQUEADOS", "true");
    vi.stubEnv("WHATSAPP_ATENDIMENTO_IA_PAGA", "false");
    vi.stubEnv("WHATSAPP_PILOTO_ENTREVISTAS_HABILITADO", "true");
    await receberMensagem(entrada);
    expect(m.modelo).not.toHaveBeenCalled(); expect(m.midia).not.toHaveBeenCalled();
    expect(m.encaminhar).toHaveBeenCalledTimes(1);
    verificarEquipe.mockResolvedValue(true);
    await receberMensagem({ ...entrada, wamid: "m2" });
    expect(m.modelo).toHaveBeenCalledTimes(1);
    expect(m.enviar).toHaveBeenCalledTimes(1);
  });
  it.each(["bloqueio", "humano", "bot_desligado", "duplicada", "ia_desligada"])("não baixa mídia em %s", async (caso) => {
    if (caso === "bloqueio") vi.stubEnv("WHATSAPP_ENVIOS_BLOQUEADOS", "true");
    if (caso === "humano") m.entrada.mockResolvedValue({ id: "c1", telefone: entrada.telefone, estado: "HUMANO" });
    if (caso === "bot_desligado") m.cfg.mockResolvedValue({ botAtivo: false });
    if (caso === "duplicada") m.entrada.mockResolvedValue(null);
    if (caso === "ia_desligada") { vi.stubEnv("WHATSAPP_ATENDIMENTO_IA_PAGA", "false"); vi.stubEnv("WHATSAPP_ATENDIMENTO_APOS_PILOTO", "true"); }
    await receberMensagem(entrada);
    expect(m.midia).not.toHaveBeenCalled(); expect(m.modelo).not.toHaveBeenCalled();
  });
  it("imagem isolada fica em consulta e não é gravada na sessão", async () => {
    await receberMensagem(entrada);
    expect(m.modelo).toHaveBeenCalledWith(expect.objectContaining({ somenteConsulta: true, imagem: expect.objectContaining({ base64: "BASE64_PRIVADO_TESTE" }) }));
    expect(JSON.stringify(m.update.mock.calls)).not.toContain("BASE64_PRIVADO_TESTE");
  });
  it.each([null, "Olha isso"])("pede em texto o assunto da primeira mídia inválida com legenda %s", async texto => {
    m.midia.mockRejectedValue(new Error("arquivo inválido"));
    await receberMensagem({ ...entrada, texto });
    expect(m.modelo).not.toHaveBeenCalled();
    expect(m.transicao).not.toHaveBeenCalled();
    expect(m.enviar).toHaveBeenCalledWith("c1", expect.stringMatching(/não consegui abrir.*texto/i), "BOT", expect.anything());
  });
  it("continua o atendimento com a legenda quando o arquivo não abre", async () => {
    m.midia.mockRejectedValue(new Error("arquivo inválido"));
    await receberMensagem({ ...entrada, texto: "Quero um corte amanhã" });
    expect(m.transicao).not.toHaveBeenCalled();
    expect(m.modelo).toHaveBeenCalledWith(expect.objectContaining({ texto: "Quero um corte amanhã", imagem: undefined }));
  });
  it("respeita atendente agora mesmo se o arquivo da mensagem não abrir", async () => {
    m.midia.mockRejectedValue(new Error("arquivo inválido"));
    await receberMensagem({ ...entrada, texto: "Atendente agora" });
    expect(m.midia).not.toHaveBeenCalled();
    expect(m.modelo).not.toHaveBeenCalled();
    expect(m.transicao).toHaveBeenCalledOnce();
    expect(m.enviar).toHaveBeenCalledWith("c1", "Pedi para a equipe continuar por aqui.", "BOT", expect.anything());
  });
  it("pede conferência humana de comprovante ilegível sem confirmar pagamento", async () => {
    m.midia.mockRejectedValue(new Error("arquivo inválido"));
    await receberMensagem({ ...entrada, texto: "Segue o comprovante, já paguei" });
    expect(m.modelo).not.toHaveBeenCalled();
    expect(m.transicao).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "c1", estado: "BOT" }), data: { estado: "HUMANO" } }));
    expect(m.enviar.mock.lastCall?.[1]).not.toMatch(/pagamento confirmado|pagamento recebido|baixa confirmada/i);
  });
  it("preserva conferência de pagamento se o arquivo sem legenda responde a um pedido de comprovante", async () => {
    m.midia.mockRejectedValue(new Error("arquivo inválido"));
    m.mensagens.mockImplementation(async (q: { take?: number }) =>
      q.take === 1 ? [{ autor: "BOT", texto: "Me envia o comprovante por aqui" }] : []);
    await receberMensagem(entrada);
    expect(m.transicao).toHaveBeenCalledOnce();
    expect(m.modelo).not.toHaveBeenCalled();
    expect(m.nota.mock.lastCall?.[0].data.texto).toMatch(/concilie antes de dar baixa/i);
  });
  it("não pede texto de novo após duas mídias seguidas sem leitura", async () => {
    m.midia.mockRejectedValue(new Error("arquivo inválido"));
    await receberMensagem(entrada);
    const primeiroAviso = m.enviar.mock.lastCall?.[1];
    m.mensagens.mockImplementation(async (q: { where?: { autor?: { in?: string[] } } }) =>
      q.where?.autor?.in?.includes("BOT") ? [{ autor: "BOT", texto: primeiroAviso }] : []);
    m.ultimaEntrada.mockResolvedValue({ wamid: "m2", criadoEm: new Date(), id: "entrada-2" });
    await receberMensagem({ ...entrada, wamid: "m2" });
    expect(m.transicao).toHaveBeenCalledOnce();
    expect(m.enviar.mock.lastCall?.[1]).not.toBe(primeiroAviso);
  });
  it("não responde se a equipe assume durante interpretação", async () => {
    m.midia.mockImplementation(async () => { m.estado.mockResolvedValue({ estado: "HUMANO" }); return { texto: "[imagem]", imagem: undefined }; });
    await receberMensagem(entrada);
    expect(m.modelo).not.toHaveBeenCalled(); expect(m.enviar).not.toHaveBeenCalled(); expect(m.update).not.toHaveBeenCalled();
  });
  it("pedido PARAR transcrito usa preferência e não o modelo", async () => {
    roleta.mockResolvedValue({ tipo: "NUDGE", jogadaId: "jogada" });
    m.midia.mockResolvedValue({ texto: "PARAR", imagem: undefined });
    await receberMensagem({ ...entrada, midia: { ...entrada.midia, tipo: "audio" } });
    expect(m.preferencia).toHaveBeenCalledWith(expect.anything(), entrada.telefone, false);
    expect(roleta).not.toHaveBeenCalled();
    expect(m.encaminhar).not.toHaveBeenCalled();
    expect(m.modelo).not.toHaveBeenCalled();
  });
  it("entrega à trilha o áudio transcrito somente após autorizar a interpretação", async () => {
    roleta.mockResolvedValue({ tipo: "UPSELL", jogadaId: "jogada" });
    m.midia.mockResolvedValue({ texto: "Pode marcar", imagem: undefined });
    await receberMensagem({ ...entrada, midia: { ...entrada.midia, tipo: "audio" } });
    expect(roleta).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "c1" }), "Pode marcar", false);
    expect(m.encaminhar).toHaveBeenCalledWith("c1", expect.stringContaining("próximo corte"));
    expect(m.modelo).not.toHaveBeenCalled();
  });
  it("não manda aviso de transferência se a equipe já respondeu durante o turno", async () => {
    m.modelo.mockResolvedValue({ resposta: "Pedi para a equipe continuar por aqui.", historico: [], ferramentas: [], passouParaHumano: true });
    m.mensagens.mockImplementation(async (q: { where?: { autor?: string } }) => q.where?.autor === "EQUIPE" ? [{ id: "resposta-equipe" }] : []);
    await receberMensagem({ ...entrada, texto: "Preciso de uma pessoa", midia: undefined });
    expect(m.enviar).not.toHaveBeenCalled();
  });
  it("avisa transferência própria quando a equipe ainda não respondeu", async () => {
    m.modelo.mockResolvedValue({ resposta: "Pedi para a equipe continuar por aqui.", historico: [], ferramentas: [], passouParaHumano: true });
    await receberMensagem({ ...entrada, texto: "Preciso de uma pessoa", midia: undefined });
    expect(m.enviar).toHaveBeenCalledTimes(1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErroNegocio } from "@/lib/erros";
import { CODIGO_ESCLARECIMENTO_EQUIPE } from "@/lib/whatsapp/equipe/preparar";
import { interpretarComando } from "@/lib/whatsapp/equipe/comandos";
import { respostaDeConversa } from "@/lib/whatsapp/equipe/conversa";
import { tratarEntradaEquipe } from "@/lib/whatsapp/equipe/entrada";
import type { IdentidadeWhatsAppEquipe } from "@/lib/whatsapp/equipe/acessos";

const m = vi.hoisted(() => ({ modelo: vi.fn(), registro: vi.fn(), identidade: vi.fn(), enviar: vi.fn(), consultar: vi.fn(), provedor: vi.fn(), preparar: vi.fn(), guardar: vi.fn(), confirmar: vi.fn() }));
vi.mock("@/lib/bot/agente", async real => ({
  ...await real<typeof import("@/lib/bot/agente")>(), modeloAnthropic: { criar: m.modelo },
}));
vi.mock("@/lib/db", () => ({ db: { entradaWhatsAppEquipe: { createMany: m.registro } } }));
vi.mock("@/lib/whatsapp/equipe/acessos", () => ({ identidadeWhatsAppEquipe: m.identidade, reconhecerEquipeWhatsApp: m.identidade }));
vi.mock("@/lib/whatsapp/equipe/consultas", () => ({ consultarPeloWhatsApp: m.consultar }));
vi.mock("@/lib/whatsapp/equipe/preparar", async real => ({
  ...await real<typeof import("@/lib/whatsapp/equipe/preparar")>(), prepararAcaoEquipe: m.preparar,
}));
vi.mock("@/lib/whatsapp/equipe/acoes", () => ({ guardarPrevia: m.guardar, reservarConfirmacao: m.confirmar }));
vi.mock("@/lib/whatsapp/canal", async real => ({
  ...await real<typeof import("@/lib/whatsapp/canal")>(), enviarTexto: m.enviar, provedorWhatsApp: m.provedor,
}));

const dono: IdentidadeWhatsAppEquipe = {
  acessoId: "acesso", revisao: 0, telefone: "5547999990000", perfil: "DONO", nome: "Ygor Teste",
  sessao: { usuarioId: "dono", nome: "Ygor Teste", papel: "DONO", barbeiroId: null, clienteId: null },
  pessoaId: null,
};
const entrada = (texto: string) => ({ telefone: dono.telefone, waId: dono.telefone, wamid: "wamid-teste", texto });
const escolha = (input: unknown) => ({
  stop_reason: "tool_use",
  content: [{ type: "tool_use", name: "encaminhar_pedido", input }],
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("WHATSAPP_ENVIOS_BLOQUEADOS", "false");
  vi.stubEnv("WHATSAPP_ATENDIMENTO_IA_PAGA", "true");
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.25);
  m.registro.mockResolvedValue({ count: 1 });
  m.identidade.mockResolvedValue(dono);
  m.provedor.mockReturnValue("evolution");
  m.enviar.mockResolvedValue({ wamid: "recebido" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("conversa interna do Leonel", () => {
  it.each(["Opa", "Fala bonitão", "Bom dia leo", "Oi, tudo bem?"])("cumprimenta sem lista depois de %s", texto => {
    const r = respostaDeConversa(texto, dono);
    expect(r).toMatch(/Ygor.*Me diz no que posso te ajudar/);
    expect(r).not.toMatch(/Ana Lima|comandos|me pede/i);
  });

  it("reconhece agradecimento e pedido incompleto sem disparar um menu", () => {
    expect(respostaDeConversa("Já vou fazer a alteração aqui", dono)).toBe("Fechou. Se precisar de ajuda, me chama.");
    expect(respostaDeConversa("Consigo", dono)).toMatch(/manda|pode enviar/i);
    expect(respostaDeConversa("Me manda o link aí", dono)).toBe("Qual link tu precisa?");
    expect(respostaDeConversa("o que tu consegue fazer", { ...dono, perfil: "LIMPEZA" })).toMatch(/checklist/);
  });

  it("entende faturamento e agenda em linguagem natural e exige código para confirmar", () => {
    expect(interpretarComando("Quanto faturei esse mês?")).toEqual({ tipo: "relatorios", foco: "faturamento" });
    expect(interpretarComando("Bom dia! Tu consegue me mostrar a agenda da Black pra hoje, por favor?"))
      .toEqual({ tipo: "agenda_todos", dia: "hoje" });
    expect(interpretarComando("Agenda de quinta", "BARBEIRO")).toEqual({ tipo: "agenda_propria", dia: "quinta" });
    expect(interpretarComando("Agenda de todos de quinta", "BARBEIRO")).toEqual({ tipo: "agenda_todos", dia: "quinta" });
    expect(interpretarComando("Pode marcar, sim")).toBeNull();
    expect(interpretarComando("Pode confirmar ABCD1234")).toBeNull();
    expect(interpretarComando("CONFIRMAR ABCD1234")).toEqual({ tipo: "confirmar", codigo: "ABCD1234" });
    expect(interpretarComando("Bom dia! Manda mensagem pro Cliente Teste remarcar o horário pra quinta às 15h"))
      .toMatchObject({ tipo: "propor_remarcacao", cliente: "cliente teste", dia: "quinta", hora: "15h" });
  });

  it.each([
    ["Consegue me passar os principais indicadores do mês?", { tipo: "indicadores" }],
    ["Consegue me enviar os indicadores da barbearia?", { tipo: "indicadores" }],
    ["Me envia o faturamento da barbearia desse mês", { tipo: "relatorios", foco: "faturamento" }],
    ["Qual foi o faturamento do mês de novembro?", { tipo: "relatorios", foco: "faturamento", competencia: { mes: 11 } }],
    ["Poderia consultar o estoque da barbearia?", { tipo: "estoque" }],
    ["Me diz quanto vou receber de comissão este mês", { tipo: "comissao_propria" }],
  ])("entende o pedido natural %s", (texto, pedido) => {
    expect(interpretarComando(texto)).toEqual(pedido);
  });

  it.each([
    "Oi, tudo bem?", "Bugou aí?", "Consigo", "União total, meu parceiro", "Me manda o link do app",
    "Quero marcar um corte pra mim com Igor na sexta às 15h", "Cancela minha assinatura",
    "Remarca meu horário para sexta às 15h", "Cancela o horário de sábado", "Quero falar com um atendente", "Tem pomada em estoque?",
  ])("devolve %s ao atendimento habitual", async texto => {
    expect(await tratarEntradaEquipe(entrada(texto), dono)).toBe(false);
    expect(m.modelo).not.toHaveBeenCalled();
    expect(m.preparar).not.toHaveBeenCalled();
    expect(m.enviar).not.toHaveBeenCalled();
  });

  it("deixa figurinha e áudio de cliente no atendimento habitual", async () => {
    const arquivo = { provedor: "evolution" as const, id: "midia-teste" };
    const audio = vi.fn().mockResolvedValue({ texto: "[Áudio transcrito automaticamente]\nQuero marcar um corte pra mim." });
    expect(await tratarEntradaEquipe({ ...entrada(""), midia: { ...arquivo, tipo: "figurinha" } }, dono, undefined, audio)).toBe(false);
    expect(audio).not.toHaveBeenCalled();
    expect(await tratarEntradaEquipe({ ...entrada(""), midia: { ...arquivo, tipo: "audio" } }, dono, undefined, audio)).toBe(false);
    expect(audio).toHaveBeenCalledOnce();
    expect(m.modelo).not.toHaveBeenCalled();
    expect(m.enviar).not.toHaveBeenCalled();
  });

  it("aceita uma consulta do intérprete, mas valida o perfil e não envia dados à recepção", async () => {
    const recepcao = { ...dono, perfil: "RECEPCAO" as const };
    m.identidade.mockResolvedValue(recepcao);
    m.modelo.mockImplementation(async params => {
      if (params.tool_choice?.type === "tool" || params.tool_choice?.type === "any") {
        throw new Error("O modelo configurado não aceita seleção forçada de ferramenta");
      }
      return { stop_reason: "tool_use", content: [
        { type: "tool_use", name: "encaminhar_pedido", input: { tipo: "indicadores" } },
      ] };
    });
    const enviando = tratarEntradaEquipe(entrada("Como estão os resultados da loja?"), recepcao);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await enviando).toBe(true);
    expect(m.modelo).toHaveBeenCalledOnce();
    expect(m.consultar).not.toHaveBeenCalled();
    expect(m.enviar).toHaveBeenCalledWith(dono.telefone, expect.stringContaining("não tem acesso"), 0, "ATENDIMENTO", false, false);
  });

  it("mantém pedidos internos fora da caixa de clientes mesmo se o modelo classificar errado", async () => {
    m.modelo.mockResolvedValue({ stop_reason: "tool_use", content: [
      { type: "tool_use", name: "encaminhar_pedido", input: { tipo: "atendimento" } },
    ] });
    const enviando = tratarEntradaEquipe(entrada("Como fechamos o faturamento no acumulado do trimestre?"), dono);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await enviando).toBe(true);
    expect(m.consultar).not.toHaveBeenCalled();
    expect(m.enviar).toHaveBeenCalledOnce();
  });

  it.each([
    { tipo: "confirmar", codigo: "AABBCCDD" },
    { tipo: "preparar", comando: "CONFIRMAR AABBCCDD" },
  ])("rejeita confirmação inventada pelo intérprete antes do backend", async input => {
    m.modelo.mockResolvedValue({ stop_reason: "tool_use", content: [
      { type: "tool_use", name: "encaminhar_pedido", input },
    ] });
    const enviando = tratarEntradaEquipe(entrada("Confirma aí a remarcação do cliente de quinta"), dono);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await enviando).toBe(true);
    expect(m.consultar).not.toHaveBeenCalled();
    expect(m.enviar).toHaveBeenCalledWith(dono.telefone, expect.stringContaining("pedido"), 0, "ATENDIMENTO", false, false);
  });

  it("completa um pedido interno em três mensagens e só prepara a prévia", async () => {
    const recepcao = { ...dono, acessoId: "recepcao-contexto", perfil: "RECEPCAO" as const };
    m.identidade.mockResolvedValue(recepcao);
    m.provedor.mockReturnValue("simulador");
    m.modelo.mockResolvedValueOnce(escolha({ tipo: "esclarecer", mensagem: "Pra qual dia tu quer remarcar?" }))
      .mockResolvedValueOnce(escolha({ tipo: "esclarecer", mensagem: "Qual o horário na sexta?" }))
      .mockResolvedValueOnce(escolha({ tipo: "preparar", comando: "remarcar Maria de Teste pra sexta às 15h" }));
    const previa = { dados: { tipo: "propor_remarcacao" }, resumo: "Remarcação de sexta." };
    m.preparar.mockResolvedValue(previa);
    m.guardar.mockResolvedValue("Remarcação de sexta. Responde CONFIRMAR AABBCCDD.");

    await tratarEntradaEquipe(entrada("Preciso remarcar o atendimento de Maria de Teste"), recepcao);
    await tratarEntradaEquipe(entrada("Na sexta"), recepcao);
    expect(m.preparar).not.toHaveBeenCalled();
    await tratarEntradaEquipe(entrada("Às 15h"), recepcao);

    expect(m.modelo.mock.calls[2][0].messages).toEqual([
      { role: "user", content: "Preciso remarcar o atendimento de Maria de Teste" },
      { role: "assistant", content: "Pra qual dia tu quer remarcar?" },
      { role: "user", content: "Na sexta" },
      { role: "assistant", content: "Qual o horário na sexta?" },
      { role: "user", content: "Às 15h" },
    ]);
    expect(m.preparar).toHaveBeenCalledExactlyOnceWith({ tipo: "propor_remarcacao", cliente: "maria de teste", dia: "sexta", hora: "15h" }, recepcao);
    expect(m.guardar).toHaveBeenCalledExactlyOnceWith(recepcao, previa);
    expect(m.confirmar).not.toHaveBeenCalled();
    expect(m.enviar.mock.calls.map(call => call[1])).toEqual([
      "Pra qual dia tu quer remarcar?",
      "Qual o horário na sexta?",
      "Remarcação de sexta. Responde CONFIRMAR AABBCCDD.",
    ]);
  });

  it("retoma o pedido quando o BarberOS só precisa desambiguar o cliente", async () => {
    const identidade = { ...dono, acessoId: "contexto-homonimos", perfil: "RECEPCAO" as const };
    m.provedor.mockReturnValue("simulador");
    m.identidade.mockResolvedValue(identidade);
    const comando = "remarcar Cliente Teste pra sexta às 15h";
    const pergunta = "Qual cliente? Cliente Teste (final 5678). Me manda só os quatro últimos dígitos do telefone correto.";
    m.preparar.mockRejectedValueOnce(new ErroNegocio(pergunta, 422, CODIGO_ESCLARECIMENTO_EQUIPE))
      .mockResolvedValueOnce({ dados: { tipo: "propor_remarcacao" }, resumo: "Remarcação." });
    m.guardar.mockResolvedValue("Remarcação. Responde CONFIRMAR AABBCCDD.");
    m.modelo.mockResolvedValueOnce(escolha({ tipo: "preparar", comando: "remarcar Cliente Teste final 5678 pra sexta às 15h" }));

    await tratarEntradaEquipe(entrada(comando), identidade);
    expect(m.guardar).not.toHaveBeenCalled();
    await tratarEntradaEquipe(entrada("5678"), identidade);

    expect(m.modelo.mock.calls[0][0].messages).toEqual([
      { role: "user", content: comando },
      { role: "assistant", content: pergunta },
      { role: "user", content: "5678" },
    ]);
    expect(m.preparar).toHaveBeenLastCalledWith(
      { tipo: "propor_remarcacao", cliente: "cliente teste final 5678", dia: "sexta", hora: "15h" },
      identidade,
    );
    expect(m.guardar).toHaveBeenCalledOnce();
    expect(m.confirmar).not.toHaveBeenCalled();
  });

  it.each([
    { acessoId: "outro-acesso" },
    { revisao: 1 },
    { sessao: { ...dono.sessao!, sessaoVersao: 1 } },
  ])("não envia contexto de uma identidade anterior para o novo acesso %j", async mudanca => {
    const anterior = { ...dono, acessoId: "contexto-restrito" };
    const atual = { ...anterior, ...mudanca };
    m.provedor.mockReturnValue("simulador");
    m.modelo.mockResolvedValueOnce(escolha({ tipo: "esclarecer", mensagem: "Qual dia para o Cliente Interno?" }));

    m.identidade.mockResolvedValue(anterior);
    await tratarEntradaEquipe(entrada("Preciso remarcar o Cliente Interno"), anterior);
    m.identidade.mockResolvedValue(atual);
    expect(await tratarEntradaEquipe(entrada("Na sexta"), atual)).toBe(false);

    expect(m.modelo).toHaveBeenCalledOnce();
    expect(m.preparar).not.toHaveBeenCalled();
  });

  it("não reutiliza uma pergunta que o canal não confirmou", async () => {
    const identidade = { ...dono, acessoId: "contexto-envio-incerto" };
    m.identidade.mockResolvedValue(identidade);
    m.enviar.mockResolvedValueOnce({ wamid: null });
    m.modelo.mockResolvedValueOnce(escolha({ tipo: "esclarecer", mensagem: "Pra qual dia tu quer remarcar?" }));

    const primeira = tratarEntradaEquipe(entrada("Preciso remarcar o Cliente Teste"), identidade);
    await vi.advanceTimersByTimeAsync(4000);
    await primeira;
    const segunda = tratarEntradaEquipe(entrada("Na sexta"), identidade);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await segunda).toBe(false);

    expect(m.modelo).toHaveBeenCalledOnce();
  });

  it("esquece um pedido pendente após o prazo", async () => {
    const identidade = { ...dono, acessoId: "contexto-expira" };
    m.provedor.mockReturnValue("simulador");
    m.identidade.mockResolvedValue(identidade);
    m.modelo.mockResolvedValueOnce(escolha({ tipo: "esclarecer", mensagem: "Qual dia tu quer remarcar?" }));

    await tratarEntradaEquipe(entrada("Preciso remarcar o Cliente Teste"), identidade);
    vi.setSystemTime(new Date(Date.now() + 11 * 60_000));
    expect(await tratarEntradaEquipe(entrada("Na sexta"), identidade)).toBe(false);

    expect(m.modelo).toHaveBeenCalledOnce();
  });

  it("espera o tempo de leitura antes de enviar ao WhatsApp", async () => {
    m.consultar.mockResolvedValue("Agenda de sexta.");
    const enviando = tratarEntradaEquipe(entrada("agenda de sexta"), dono);
    await vi.advanceTimersByTimeAsync(3999);
    expect(m.enviar).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await enviando;
    expect(m.enviar).toHaveBeenCalledOnce();
    expect(m.enviar).toHaveBeenCalledWith(dono.telefone, "Agenda de sexta.", 0, "ATENDIMENTO", false, false);
  });

  it("conserva a permissão do relatório na pergunta de faturamento", async () => {
    const barbeiro = { ...dono, perfil: "BARBEIRO" as const };
    m.identidade.mockResolvedValue(barbeiro);
    const enviando = tratarEntradaEquipe(entrada("Quanto faturei esse mês?"), barbeiro);
    await vi.advanceTimersByTimeAsync(4000);
    await enviando;
    expect(m.consultar).not.toHaveBeenCalled();
    expect(m.enviar).toHaveBeenCalledWith(dono.telefone, expect.stringContaining("não tem acesso"), 0, "ATENDIMENTO", false, false);
  });

  it("bloqueia a resposta se a permissão mudou durante a pausa", async () => {
    m.identidade.mockResolvedValueOnce(dono).mockResolvedValueOnce({ ...dono, revisao: 1 });
    m.consultar.mockResolvedValue("Agenda de sexta.");
    const enviando = tratarEntradaEquipe(entrada("agenda de sexta"), dono);
    await vi.advanceTimersByTimeAsync(4000);
    await enviando;
    expect(m.enviar).not.toHaveBeenCalled();
  });

  it("reaproveita tempo já gasto na consulta em vez de somar toda a pausa", async () => {
    m.consultar.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve("A Black registrou R$ 100 de receita neste mês."), 4200)));
    const enviando = tratarEntradaEquipe(entrada("Quanto faturei esse mês?"), dono);
    await vi.advanceTimersByTimeAsync(4199);
    expect(m.enviar).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await enviando;
    expect(m.consultar).toHaveBeenCalledWith({ tipo: "relatorios", foco: "faturamento" }, dono);
    expect(m.enviar).toHaveBeenCalledOnce();
  });
});

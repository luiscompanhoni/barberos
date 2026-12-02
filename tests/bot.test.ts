import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";

// O loop do bot nao precisa de banco: as ferramentas sao injetadas.
vi.mock("@/lib/bot/ferramentas", () => ({ FERRAMENTAS: [], executarFerramenta: vi.fn() }));
const { executarTurno } = await import("@/lib/bot/agente");
const { calendario, contextoDaMensagem } = await import("@/lib/bot/prompt");

type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;
type Bloco = Anthropic.Beta.BetaContentBlock;

function resposta(content: unknown[], stop_reason: string): Anthropic.Beta.BetaMessage {
  return { id: "msg", type: "message", role: "assistant", model: "teste", content: content as Bloco[], stop_reason, stop_sequence: null } as unknown as Anthropic.Beta.BetaMessage;
}

/** Modelo falso que devolve respostas roteirizadas e guarda o que recebeu. */
function modeloRoteirizado(respostas: Anthropic.Beta.BetaMessage[]) {
  const chamadas: Params[] = [];
  return {
    chamadas,
    modelo: {
      criar: async (p: Params) => {
        chamadas.push(structuredClone(p));
        const r = respostas.shift();
        if (!r) throw new Error("sem resposta roteirizada");
        return r;
      },
    },
  };
}

const ctx = { conversaId: "c1", telefone: "5511999990000", nomePerfil: "Ana" };
const base = { sistema: "sistema", contexto: "<contexto>agora</contexto>", ctx, nomeModelo: "claude-opus-5-5" };

describe("executarTurno", () => {
  it.each([["a segunda", "14:00", true], ["sim", "14:00", false], ["a segunda", "10:30", false]])(
    "agendamento só usa a escolha escrita %s, horário %s", async (texto, horario, executar) => {
      const oferta = { data: "2026-11-18", servico_id: "corte", barbeiro_id: "tainan", servicos_adicionais: ["barba"] };
      const { modelo } = modeloRoteirizado([
        resposta([{ type: "tool_use", id: "t1", name: "agendar", input: { ...oferta, horario } }], "tool_use"),
        resposta([{ type: "text", text: "Certo." }], "end_turn"),
      ]);
      const executor = vi.fn().mockResolvedValue({ texto: "Agendado." });
      await executarTurno({ ...base, ctx: { ...ctx, textoEntrada: texto },
        historico: [
          { role: "user", content: "Quais horários tem?" },
          { role: "assistant", content: [{ type: "tool_use", id: "oferta", name: "consultar_horarios", input: oferta }] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: "oferta", content: JSON.stringify({
            data: oferta.data, opcoes: ["10:30", "14:00"].map(h => ({ horario: h, barbeiro_id: oferta.barbeiro_id })),
          }) }] },
          { role: "assistant", content: "Corte e barba com o Tainan na quarta às 10:30 ou 14:00. Qual fica melhor?" },
        ], texto, modelo, executor });
      expect(executor).toHaveBeenCalledTimes(executar ? 1 : 0);
    },
  );

  it.each([{ data: "2026-11-19" }, { barbeiro_id: "outro" }, { servico_id: "outro" }, { servicos_adicionais: [] }])(
    "rejeita a segunda opção se a reserva mudar os dados consultados %j", async divergencia => {
      const oferta = { data: "2026-11-18", servico_id: "corte", servicos_adicionais: ["barba"] };
      const { modelo } = modeloRoteirizado([
        resposta([{ type: "tool_use", id: "t1", name: "agendar", input: { ...oferta, horario: "14:00", barbeiro_id: "tainan", ...divergencia } }], "tool_use"),
        resposta([{ type: "text", text: "Vou conferir as opções." }], "end_turn"),
      ]);
      const executor = vi.fn().mockResolvedValue({ texto: "Agendado." });
      const texto = "a segunda";
      await executarTurno({ ...base, ctx: { ...ctx, textoEntrada: texto }, texto, modelo, executor, historico: [
        { role: "user", content: "Quais horários tem?" },
        { role: "assistant", content: [{ type: "tool_use", id: "oferta", name: "consultar_horarios", input: oferta }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "oferta", content: JSON.stringify({
          data: oferta.data, opcoes: ["10:30", "14:00"].map(h => ({ horario: h, barbeiro_id: "tainan" })),
        }) }] },
        { role: "assistant", content: "Corte e barba com o Tainan na quarta às 10:30 ou 14:00. Qual fica melhor?" },
      ] });
      expect(executor).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["Pode marcar.", 1], ["Pode marcar às 17 horas e 20 minutos.", 1],
    ["Pode marcar às 17 horas e 25 minutos.", 0], ["Tem vaga às 17 horas e 20 minutos?", 0],
    ["Não quero marcar.", 0],
  ])(
    "usa apenas a confirmação explícita transcrita para a vaga verificada: %s", async (transcricao, esperadas) => {
      const oferta = { data: "2026-11-18", servico_id: "corte", barbeiro_id: "igor", horario: "17:20" };
      const { modelo } = modeloRoteirizado([
        resposta([{ type: "tool_use", id: "t1", name: "agendar", input: oferta }], "tool_use"),
        resposta([{ type: "text", text: "Certo." }], "end_turn"),
      ]);
      const executor = vi.fn().mockResolvedValue({ texto: "Agendado." });
      await executarTurno({ ...base, ctx: { ...ctx, textoEntrada: null, textoConfirmacaoReserva: transcricao }, texto: transcricao,
        modelo, executor, historico: [
          { role: "user", content: "Tem corte na quarta?" },
          { role: "assistant", content: [{ type: "tool_use", id: "vaga", name: "consultar_horarios", input: oferta }] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: "vaga", content: JSON.stringify({
            data: oferta.data, opcoes: [{ horario: oferta.horario, barbeiro_id: oferta.barbeiro_id }],
          }) }] },
          { role: "assistant", content: "Tem corte com Igor às 17h20. Posso marcar?" },
        ] });
      expect(executor).toHaveBeenCalledTimes(esperadas);
    },
  );

  it.each([
    ["Corte às 17:20 com teu prêmio da roleta. Posso marcar?", 1],
    ["Corte às 17:20. Posso marcar?", 0],
    ["Corte às 17:20 sem usar o prêmio. Posso marcar?", 0],
  ])("só junta o prêmio ao horário com aceite da proposta %s", async (proposta, chamadas) => {
    const vaga = { data: "2026-12-01", servico_id: "corte", barbeiro_id: "igor", horario: "17:20" };
    const texto = "Pode marcar";
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "agendar", input: { ...vaga, usar_premio_roleta: true } }], "tool_use"),
      resposta([{ type: "text", text: "Certo." }], "end_turn"),
    ]);
    const executor = vi.fn().mockResolvedValue({ texto: "Agendado." });
    await executarTurno({ ...base, ctx: { ...ctx, textoEntrada: texto }, texto, modelo, executor, historico: [
      { role: "user", content: "Tem corte?" },
      { role: "assistant", content: [{ type: "tool_use", id: "vaga", name: "consultar_horarios", input: vaga }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "vaga", content: JSON.stringify({
        data: vaga.data, opcoes: [{ horario: vaga.horario, barbeiro_id: vaga.barbeiro_id }],
      }) }] },
      { role: "assistant", content: proposta },
    ] });
    expect(executor).toHaveBeenCalledTimes(chamadas);
  });

  it("reserva o esforço máximo para uma rodada ainda sem solução no WhatsApp", async () => {
    const consultas = Array.from({ length: 4 }, (_, i) => resposta([
      { type: "tool_use", id: "t" + i, name: "consultar_horarios", input: {} },
    ], "tool_use"));
    const { modelo, chamadas } = modeloRoteirizado([...consultas, resposta([{ type: "text", text: "Achei outra opção." }], "end_turn")]);
    const executor = vi.fn().mockResolvedValue({ texto: "Vaga consultada." });
    await executarTurno({ ...base, historico: [], texto: "Tem horário?", modelo, executor,
      ctx: { ...ctx, transferencia: { ultimaEntradaEm: new Date(), recusaAutomaticas: false } } });
    expect(chamadas.map(c => c.output_config?.effort)).toEqual(["low", "low", "low", "medium", "max"]);
  });

  it("interrompe ferramentas se a equipe assumir enquanto o modelo responde", async () => {
    const { modelo } = modeloRoteirizado([resposta([{ type: "tool_use", id: "t1", name: "agendar", input: {} }], "tool_use")]);
    const podeContinuar = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const executor = vi.fn();
    const r = await executarTurno({ ...base, historico: [], texto: "Pode marcar", modelo, executor, podeContinuar });
    expect(r.interrompido).toBe(true); expect(r.resposta).toBe(""); expect(executor).not.toHaveBeenCalled();
    expect(r.historico.at(-1)?.content).toEqual([expect.objectContaining({ type: "tool_result", tool_use_id: "t1", is_error: true, content: expect.stringContaining("Não executado") })]);
  });
  it("preserva a mensagem quando uma entrada nova interrompe antes da chamada ao modelo", async () => {
    const { modelo, chamadas } = modeloRoteirizado([]);
    const r = await executarTurno({ ...base, historico: [], texto: "Pedido anterior", modelo, podeContinuar: async () => false });
    expect(r.interrompido).toBe(true); expect(chamadas).toHaveLength(0);
    expect(r.historico).toEqual([{ role: "user", content: [{ type: "text", text: base.contexto }, { type: "text", text: "Pedido anterior" }] }]);
  });
  it("guarda a primeira ação e pareia a segunda cancelada, sem repetir a ação no próximo turno", async () => {
    let atual = true;
    const { modelo } = modeloRoteirizado([resposta([
      { type: "tool_use", id: "t1", name: "agendar", input: { horario: "14:00" } },
      { type: "tool_use", id: "t2", name: "agendar", input: { horario: "15:00" } },
    ], "tool_use")]);
    const executor = vi.fn(async () => { atual = false; return { texto: "Agendamento a1 criado às 14:00." }; });
    const r = await executarTurno({ ...base, historico: [], texto: "Pode marcar", modelo, executor, podeContinuar: async () => atual });
    expect(r.interrompido).toBe(true); expect(r.passouParaHumano).toBe(false);
    expect(executor).toHaveBeenCalledExactlyOnceWith("agendar", { horario: "14:00" }, ctx);
    expect(r.ferramentas).toEqual(["agendar"]);
    expect(r.historico.at(-1)?.content).toEqual([
      { type: "tool_result", tool_use_id: "t1", content: "Agendamento a1 criado às 14:00.", is_error: undefined },
      expect.objectContaining({ type: "tool_result", tool_use_id: "t2", is_error: true, content: expect.stringContaining("Não executado") }),
    ]);
    const proximo = modeloRoteirizado([resposta([{ type: "text", text: "O primeiro horário já foi criado; a equipe vai conferir a alteração." }], "end_turn")]);
    await executarTurno({ ...base, historico: r.historico, texto: "Não faça o segundo", modelo: proximo.modelo, executor });
    expect(executor).toHaveBeenCalledTimes(1);
    expect(proximo.chamadas[0].messages.slice(0, 3)).toEqual(r.historico);
  });
  it("conclui o aviso do próprio encaminhamento sem voltar a executar ações", async () => {
    let ativo = true;
    const { modelo, chamadas } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "chamar_atendente", input: {} }], "tool_use"),
    ]);
    const executor = vi.fn(async () => { ativo = false; return { texto: "Encaminhado", passouParaHumano: true }; });
    const r = await executarTurno({ ...base, historico: [], texto: "Quero uma pessoa", modelo, executor, podeContinuar: async () => ativo });
    expect(r.interrompido).not.toBe(true); expect(r.resposta).toBe("Pedi para a equipe continuar por aqui."); expect(executor).toHaveBeenCalledTimes(1);
    expect(chamadas).toHaveLength(1);
  });
  it("encaminha imagem ao modelo existente e bloqueia alteração baseada só em figurinha", async () => {
    const { modelo, chamadas } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "agendar", input: {} }], "tool_use"),
      resposta([{ type: "text", text: "Confirma por texto o dia e o horário?" }], "end_turn"),
    ]);
    const executor = vi.fn();
    await executarTurno({ ...base, historico: [], texto: "[figurinha]", imagem: { tipo: "image/jpeg", base64: "aW1hZ2Vt" }, somenteConsulta: true, modelo, executor });
    expect(chamadas[0].messages[0].content).toContainEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "aW1hZ2Vt" } });
    expect(executor).not.toHaveBeenCalled();
  });
  it("não executa chamadas posteriores depois de transferir para humano", async () => {
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "chamar_atendente", input: {} }, { type: "tool_use", id: "t2", name: "agendar", input: {} }], "tool_use"),
      resposta([{ type: "text", text: "A equipe vai conferir." }], "end_turn"),
    ]);
    const executor = vi.fn().mockResolvedValue({ texto: "Encaminhado", passouParaHumano: true });
    await executarTurno({ ...base, historico: [], texto: "Quero atendente", modelo, executor });
    expect(executor).toHaveBeenCalledTimes(1);
  });
  it("rejeita transferência prematura de pedido resolvível e permite a consulta", async () => {
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "catalogo", name: "listar_servicos", input: {} }], "tool_use"),
      resposta([{ type: "tool_use", id: "t1", name: "chamar_atendente", input: { motivo: "agendamento" } }], "tool_use"),
      resposta([{ type: "tool_use", id: "t2", name: "consultar_horarios", input: { data: "2026-10-01", servico_id: "s1" } }], "tool_use"),
      resposta([{ type: "text", text: "Tem 14h." }], "end_turn"),
    ]);
    const executor = vi.fn().mockResolvedValue({ texto: "14h" });
    const texto = "Quero marcar um horário para quinta.";
    const r = await executarTurno({ ...base, historico: [], texto, modelo, executor,
      ctx: { ...base.ctx, textoEntrada: texto, transferencia: { ultimaEntradaEm: new Date(), recusaAutomaticas: false } } });
    expect(executor.mock.calls.map(([nome]) => nome)).toEqual(["listar_servicos", "consultar_horarios"]);
    expect(r.passouParaHumano).toBe(false);
    expect(r.resposta).toBe("Tem 14h.");
  });
  it("continua após encontrar uma vaga, mesmo se o modelo tentar encaminhar", async () => {
    const { modelo, chamadas } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "consultar_horarios", input: {} }], "tool_use"),
      resposta([{ type: "tool_use", id: "t2", name: "chamar_atendente", input: { motivo: "retorno de consulta" } }], "tool_use"),
      resposta([{ type: "text", text: "Tenho vaga às 17h20. Pode ser pra ti?" }], "end_turn"),
    ]);
    const executor = vi.fn(async (nome: string) => nome === "consultar_horarios"
      ? { texto: '{"opcoes":[{"horario":"17:20"}]}' }
      : { texto: "Encaminhado", passouParaHumano: true });
    const texto = "Tem horário hoje às 17h20?";
    const r = await executarTurno({ ...base, historico: [], texto, modelo, executor,
      ctx: { ...base.ctx, textoEntrada: texto, transferencia: { ultimaEntradaEm: new Date(), recusaAutomaticas: false } } });
    expect(executor.mock.calls.map(([nome]) => nome)).toEqual(["consultar_horarios"]);
    expect(r.passouParaHumano).toBe(false);
    expect(r.resposta).toContain("17h20");
    expect(chamadas.every(c => c.output_config?.effort === "low")).toBe(true);
  });

  it.each(["O app fica carregando", "Quanto custa um degradê?", "Qual é o meu plano?"])("pede detalhe ou resolve no próprio chat: %s", async texto => {
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "chamar_atendente", input: { motivo: "dúvida comum" } }], "tool_use"),
      resposta([{ type: "text", text: "Consigo conferir isso por aqui." }], "end_turn"),
    ]);
    const executor = vi.fn(async () => ({ texto: "Transferido", passouParaHumano: true }));
    const r = await executarTurno({ ...base, historico: [], texto, modelo, executor,
      ctx: { ...base.ctx, textoEntrada: texto, transferencia: { ultimaEntradaEm: new Date(), recusaAutomaticas: false } } });
    expect(executor).not.toHaveBeenCalled();
    expect(r.resposta).toBe("Consigo conferir isso por aqui.");
  });

  it("permite encaminhar um bloqueio confirmado pelo sistema", async () => {
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "link_pagamento_assinatura", input: {} }], "tool_use"),
      resposta([{ type: "tool_use", id: "t2", name: "chamar_atendente", input: { motivo: "cobrança em conferência" } }], "tool_use"),
    ]);
    const executor = vi.fn(async (nome: string) => nome === "link_pagamento_assinatura"
      ? { texto: "A fatura requer conferência.", precisaEquipe: true, erro: true }
      : { texto: "Encaminhado", passouParaHumano: true });
    const texto = "Me manda o link do meu plano";
    const r = await executarTurno({ ...base, historico: [], texto, modelo, executor,
      ctx: { ...base.ctx, textoEntrada: texto, transferencia: { ultimaEntradaEm: new Date(), recusaAutomaticas: false } } });
    expect(executor.mock.calls.map(([nome]) => nome)).toEqual(["link_pagamento_assinatura", "chamar_atendente"]);
    expect(r.passouParaHumano).toBe(true);
  });

  it("preserva o encaminhamento direto mesmo quando o cliente informa o assunto", async () => {
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "chamar_atendente", input: { motivo: "atendimento humano" } }], "tool_use"),
    ]);
    const executor = vi.fn(async () => ({ texto: "Transferido", passouParaHumano: true }));
    const texto = "Quero falar com um atendente agora, é sobre meu horário.";
    const r = await executarTurno({ ...base, historico: [], texto, modelo, executor,
      ctx: { ...base.ctx, textoEntrada: texto, transferencia: { ultimaEntradaEm: new Date(), recusaAutomaticas: false } } });
    expect(r.passouParaHumano).toBe(true);
    expect(executor).toHaveBeenCalledOnce();
  });

  it("não reexecuta uma alteração cujo resultado ficou incerto", async () => {
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "agendar", input: {} }], "tool_use"),
      resposta([{ type: "tool_use", id: "t2", name: "agendar", input: {} }], "tool_use"),
      resposta([{ type: "tool_use", id: "t3", name: "chamar_atendente", input: { motivo: "conferir alteração" } }], "tool_use"),
    ]);
    const executor = vi.fn(async (nome: string) => nome === "agendar"
      ? { texto: "Checar o resultado com a equipe.", erro: true, precisaEquipe: true }
      : { texto: "Transferido", passouParaHumano: true });
    const r = await executarTurno({ ...base, historico: [], texto: "Pode marcar", modelo, executor,
      ctx: { ...base.ctx, transferencia: { ultimaEntradaEm: new Date(), recusaAutomaticas: false } } });
    expect(executor.mock.calls.map(([nome]) => nome)).toEqual(["agendar", "chamar_atendente"]);
    expect(r.passouParaHumano).toBe(true);
  });

  it("mantém a conversa no bot ao esgotar as tentativas sem ação ou pendência que exija equipe", async () => {
    const { modelo } = modeloRoteirizado(Array.from({ length: 8 }, (_, i) => resposta([
      { type: "tool_use", id: "t" + i, name: "chamar_atendente", input: { motivo: "dúvida" } },
    ], "tool_use")));
    const executor = vi.fn(async () => ({ texto: "Transferido", passouParaHumano: true }));
    const texto = "Queria saber se tem vaga amanhã";
    const r = await executarTurno({ ...base, historico: [], texto, modelo, executor,
      ctx: { ...base.ctx, textoEntrada: texto, transferencia: { ultimaEntradaEm: new Date(), recusaAutomaticas: false } } });
    expect(executor).not.toHaveBeenCalled();
    expect(r.passouParaHumano).toBe(false);
    expect(r.resposta).not.toMatch(/chamar|passar (?:pra|para) equipe/i);
  });

  it("executa ferramentas e devolve o texto final", async () => {
    const { modelo, chamadas } = modeloRoteirizado([
      resposta([
        { type: "text", text: "Vou ver." },
        { type: "tool_use", id: "t1", name: "consultar_horarios", input: { data: "2026-10-01", servico_id: "s1" } },
        { type: "tool_use", id: "t2", name: "listar_servicos", input: {} },
      ], "tool_use"),
      resposta([{ type: "text", text: "Tenho 14h ou 15h com o Joao." }], "end_turn"),
    ]);
    const executor = vi.fn(async (nome: string) => ({ texto: nome === "listar_servicos" ? "[]" : "{\"horarios\":[\"14:00\"]}" }));

    const r = await executarTurno({ ...base, historico: [], texto: "tem horario quinta?", modelo, executor });

    expect(r.resposta).toBe("Tenho 14h ou 15h com o Joao.");
    expect(executor).toHaveBeenCalledTimes(2);
    expect(r.ferramentas).toEqual(["consultar_horarios", "listar_servicos"]);
    // As duas respostas de ferramenta vao juntas numa unica mensagem.
    const seg = chamadas[1].messages;
    const ultima = seg[seg.length - 1];
    expect(ultima.role).toBe("user");
    expect((ultima.content as unknown[]).length).toBe(2);
    // Parametros do modelo atual: effort baixo, fallback e cache.
    expect(chamadas[0].output_config).toEqual({ effort: "low" });
    expect(chamadas[0].fallbacks).toBe("default");
    expect(chamadas[0].cache_control).toEqual({ type: "ephemeral" });
  });

  it("historico so cresce: o que ja foi enviado nao muda", async () => {
    const anterior: Anthropic.Beta.BetaMessageParam[] = [
      { role: "user", content: [{ type: "text", text: "oi" }] },
      { role: "assistant", content: [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text: "Ola!" }] },
    ];
    const copia = structuredClone(anterior);
    const { modelo, chamadas } = modeloRoteirizado([resposta([{ type: "text", text: "Claro." }], "end_turn")]);
    const r = await executarTurno({ ...base, historico: anterior, texto: "quero cortar", modelo, executor: vi.fn() });

    expect(chamadas[0].messages.slice(0, 2)).toEqual(copia);
    expect(r.historico.slice(0, 2)).toEqual(copia);
    expect(r.historico).toHaveLength(4);
  });

  it("recusa do modelo nao altera o historico", async () => {
    const { modelo } = modeloRoteirizado([resposta([], "refusal")]);
    const r = await executarTurno({ ...base, historico: [], texto: "...", modelo, executor: vi.fn() });
    expect(r.recusado).toBe(true);
    expect(r.historico).toEqual([]);
  });
  it("recusa posterior preserva o resultado de uma ferramenta já executada", async () => {
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "agendar", input: {} }], "tool_use"),
      resposta([], "refusal"),
    ]);
    const executor = vi.fn(async () => ({ texto: "Agendamento a1 criado." }));
    const r = await executarTurno({ ...base, historico: [], texto: "Pode marcar", modelo, executor });
    expect(r.recusado).toBe(true); expect(executor).toHaveBeenCalledTimes(1);
    expect(r.historico).toHaveLength(3);
    expect(r.historico.at(-1)?.content).toEqual([{ type: "tool_result", tool_use_id: "t1", content: "Agendamento a1 criado.", is_error: undefined }]);
    const proximo = modeloRoteirizado([resposta([{ type: "text", text: "A equipe vai conferir o agendamento existente." }], "end_turn")]);
    await executarTurno({ ...base, historico: r.historico, texto: "Confira", modelo: proximo.modelo, executor });
    expect(executor).toHaveBeenCalledTimes(1);
    expect(proximo.chamadas[0].messages.slice(0, 3)).toEqual(r.historico);
  });

  it("marca passagem para humano quando a ferramenta pede", async () => {
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "t1", name: "chamar_atendente", input: { motivo: "reclamacao" } }], "tool_use"),
      resposta([{ type: "text", text: "Ja chamei alguem da equipe." }], "end_turn"),
    ]);
    const executor = vi.fn(async () => ({ texto: "ok", passouParaHumano: true }));
    const r = await executarTurno({ ...base, historico: [], texto: "quero reclamar", modelo, executor });
    expect(r.passouParaHumano).toBe(true);
  });

  it("modelo antigo nao recebe parametros so da familia atual", async () => {
    const { modelo, chamadas } = modeloRoteirizado([resposta([{ type: "text", text: "oi" }], "end_turn")]);
    await executarTurno({ ...base, nomeModelo: "claude-haiku-4-5", historico: [], texto: "oi", modelo, executor: vi.fn() });
    expect(chamadas[0].output_config).toBeUndefined();
    expect(chamadas[0].fallbacks).toBeUndefined();
  });
});

describe("prompt", () => {
  it("permite consultar um presente a partir de imagem sem autorizar ação", async () => {
    const { modelo } = modeloRoteirizado([
      resposta([{ type: "tool_use", id: "p", name: "meus_presentes", input: {} }], "tool_use"),
      resposta([{ type: "text", text: "Esse prêmio está disponível." }], "end_turn"),
    ]);
    const executor = vi.fn().mockResolvedValue({ texto: "Prêmio confirmado disponível" });
    await executarTurno({ ...base, historico: [], texto: "[imagem recebida]", somenteConsulta: true, modelo, executor });
    expect(executor).toHaveBeenCalledWith("meus_presentes", {}, base.ctx);
  });
  it("calendario marca hoje e amanha com o dia da semana", () => {
    const c = calendario("2026-09-29", 3);
    expect(c).toBe("terça 2026-09-29 (hoje); quarta 2026-09-30 (amanhã); quinta 2026-10-01");
  });
  it("contexto de inicio de sessao traz calendario e cliente", () => {
    const t = contextoDaMensagem({
      agora: Date.parse("2026-09-29T17:40:00Z"), fuso: "America/Sao_Paulo", inicioDeSessao: true,
      janelaDias: 2, cliente: null, nomePerfil: "Ana",
    });
    expect(t).toContain("Agora: 2026-09-29 14:40");
    expect(t).toContain("Calendário:");
    expect(t).toContain("Cliente sem cadastro");
  });
  it("reconhece a abertura de reativação pela apresentação do Leonel", () => {
    const t = contextoDaMensagem({
      agora: Date.parse("2026-11-17T17:40:00Z"), fuso: "America/Sao_Paulo", inicioDeSessao: false,
      janelaDias: 2, cliente: { nome: "Ygor" }, nomePerfil: null,
      avisos: ["Fala, Ygor!", "Aqui é o Leonel da Black."],
    });
    expect(t).toContain("O cliente respondeu à abertura da reativação.");
  });
});

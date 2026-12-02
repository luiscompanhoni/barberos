import Anthropic from "@anthropic-ai/sdk";
import { registrarConsumoIaLocal } from "@/lib/financeiro/consumo-ia-local";
import type { ImagemBot } from "./multimodal";
import { executarFerramenta, FERRAMENTAS, type ContextoBot, type ResultadoFerramenta } from "./ferramentas";
import { confirmouReserva } from "./escolha-horario";
import { operacoesDeAtendimento, pedidoDePessoa, precisaDeEquipe } from "./triagem-atendimento";
import { confirmouTrocaNoWhatsApp, propostaDeTrocaConferida } from "./confirmacao-plano";

type Msg = Anthropic.Beta.BetaMessageParam;
type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;

/** Interface minima do modelo (permite testar o loop com um modelo falso). */
export type Modelo = { criar(params: Params, opcoes?: { signal?: AbortSignal; maxRetries?: number }): Promise<Anthropic.Beta.BetaMessage> };

export const MODELO_PADRAO = process.env.BOT_MODELO ?? "claude-opus-5-5";
const MAX_VOLTAS = 8;

/** Modelos da familia atual aceitam effort e fallback de recusa no servidor. */
export function extrasDoModelo(modelo: string, esforco: "low" | "medium" | "max" = "low"): Partial<Params> {
  if (/^claude-(opus-5|fable-5|sonnet-5-5)/.test(modelo)) {
    return {
      output_config: { effort: esforco },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    };
  }
  return {};
}

let clienteAnthropic: Anthropic | null = null;
export const modeloAnthropic: Modelo = {
  criar: async (params, opcoes) => {
    clienteAnthropic ??= new Anthropic();
    const resposta = await clienteAnthropic.beta.messages.create(params, opcoes);
    await registrarConsumoIaLocal(resposta);
    return resposta;
  },
};

export type ResultadoTurno = {
  resposta: string;
  /** Historico da sessao depois do turno (so cresce: o que foi enviado nao e reescrito). */
  historico: Msg[];
  passouParaHumano: boolean;
  recusado: boolean;
  ferramentas: string[];
  interrompido?: boolean;
};

/**
 * Um turno do cliente: envia a mensagem, executa as ferramentas pedidas pelo
 * modelo e devolve o texto final para mandar no WhatsApp.
 */
export async function executarTurno(p: {
  sistema: string;
  historico: Msg[];
  contexto: string;
  texto: string;
  imagem?: ImagemBot;
  /** Imagem/figurinha sem texto não autoriza efeitos operacionais. */
  somenteConsulta?: boolean;
  ferramentasPermitidas?: ReadonlySet<string>;
  /** Recepção pode assumir enquanto download/modelo está em andamento. */
  podeContinuar?: () => Promise<boolean>;
  ctx: ContextoBot;
  modelo?: Modelo;
  nomeModelo?: string;
  executor?: (nome: string, entrada: unknown, ctx: ContextoBot) => Promise<ResultadoFerramenta>;
}): Promise<ResultadoTurno> {
  const modelo = p.modelo ?? modeloAnthropic;
  const nomeModelo = p.nomeModelo ?? MODELO_PADRAO;
  const executar = p.executor ?? executarFerramenta;
  const impedimentos = new Set<string>();
  let acaoExecutada = false;
  const transferencia = p.ctx.transferencia;
  const textoReserva = p.ctx.textoConfirmacaoReserva?.replace(
    /\b([01]?\d|2[0-3])\s+horas?\s+e\s+([0-5]?\d)\s+minutos?\b/gi,
    (_, hora: string, minuto: string) => `${hora}:${minuto.padStart(2, "0")}`,
  ) ?? p.ctx.textoEntrada;
  const assunto = transferencia?.assuntoPendente
    ? pedidoDePessoa(p.texto) === "perguntar" ? transferencia.assuntoPendente : `${transferencia.assuntoPendente} ${p.texto}`
    : p.texto;
  const ferramentas = p.ferramentasPermitidas ? FERRAMENTAS.filter(f => p.ferramentasPermitidas?.has(f.name)) : FERRAMENTAS;
  const ultimaProposta = p.historico.findLast(m => m.role === "assistant" && typeof m.content === "string")?.content;
  const proposta = typeof ultimaProposta === "string" ? ultimaProposta : "";
  const historico: Msg[] = [
    ...p.historico,
    { role: "user", content: [
      { type: "text", text: p.contexto }, { type: "text", text: p.texto },
      ...(p.imagem ? [{ type: "image" as const, source: { type: "base64" as const, media_type: p.imagem.tipo, data: p.imagem.base64 } }] : []),
    ] },
  ];
  const usadas: string[] = [];
  let passouParaHumano = false;
  const interromper = (): ResultadoTurno => ({ resposta: "", historico, passouParaHumano: false, recusado: false, ferramentas: usadas, interrompido: true });

  for (let volta = 0; volta < MAX_VOLTAS; volta++) {
    if (!passouParaHumano && p.podeContinuar && !await p.podeContinuar()) return interromper();
    const esforco = transferencia && !acaoExecutada && volta >= 3
      ? volta === 4 && nomeModelo === "claude-opus-5-5" ? "max" : "medium"
      : "low";
    const r = await modelo.criar({
      model: nomeModelo,
      max_tokens: esforco === "max" ? 12000 : 8000,
      system: [{ type: "text", text: p.sistema }],
      tools: ferramentas,
      messages: historico,
      cache_control: { type: "ephemeral" }, // cacheia o prefixo (ferramentas + sistema + conversa)
      ...extrasDoModelo(nomeModelo, esforco),
    });

    if (r.stop_reason === "refusal") {
      return { resposta: "", historico: usadas.length ? historico : p.historico, passouParaHumano: false, recusado: true, ferramentas: usadas };
    }

    historico.push({ role: "assistant", content: r.content }); // conteudo inteiro, sem editar

    if (r.stop_reason === "pause_turn") continue;

    const chamadas = r.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (r.stop_reason !== "tool_use" || !chamadas.length) {
      const texto = r.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      return { resposta: texto, historico, passouParaHumano, recusado: false, ferramentas: usadas };
    }

    // Todas as respostas das ferramentas voltam numa unica mensagem.
    const resultados: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const c of chamadas) {
      if (!passouParaHumano && p.podeContinuar && !await p.podeContinuar()) {
        // Todo tool_use precisa de um resultado, inclusive quando não foi executado.
        for (const pendente of chamadas.slice(resultados.length)) resultados.push({
          type: "tool_result", tool_use_id: pendente.id, is_error: true,
          content: "Não executado: a conversa mudou ou a equipe assumiu. Confira o pedido atual antes de qualquer nova ação.",
        });
        historico.push({ role: "user", content: resultados });
        return interromper();
      }
      usadas.push(c.name);
      const consulta = ["listar_servicos", "consultar_horarios", "meus_agendamentos", "listar_planos", "minha_assinatura", "meus_presentes",
        "oferta_cancelamento", "chamar_atendente", "minha_preferencia_de_atendimento", "consultar_produto"].includes(c.name);
      const pediuPremio = c.name === "agendar" && c.input !== null && typeof c.input === "object" &&
        "usar_premio_roleta" in c.input && c.input.usar_premio_roleta === true;
      const semHorarioConfirmado = c.name === "agendar" && (textoReserva !== undefined || pediuPremio) &&
        !confirmouReserva(textoReserva ?? null, p.historico, c.input);
      const premioNaProposta = /\b(?:com|usando|usar|aplicar|resgatar) (?:(?:o|teu|seu) )?pr[eê]mio\b/i.test(proposta);
      const semPremioConfirmado = pediuPremio && (!premioNaProposta || /\bsem (?:(?:usar|aplicar|resgatar) )?(?:(?:o|teu|seu) )?pr[eê]mio\b/i.test(proposta));
      const semTrocaConfirmada = c.name === "solicitar_troca_plano" &&
        (!confirmouTrocaNoWhatsApp(p.ctx.textoEntrada) || !propostaDeTrocaConferida(proposta, c.input));
      const triagemPendente = c.name === "chamar_atendente" && transferencia && !impedimentos.size &&
        !precisaDeEquipe(assunto, transferencia.agendaExternaAtiva);
      const res: ResultadoFerramenta = passouParaHumano
        ? { texto: "A equipe assumiu. Não execute mais ações nesta conversa.", erro: true }
        : impedimentos.has(c.name) && operacoesDeAtendimento.has(c.name)
          ? { texto: "Essa alteração já ficou pendente de conferência. Consulte o estado ou chame a equipe sem repetir a ação.", erro: true }
        : triagemPendente
          ? { texto: "Use os resultados já conferidos para responder e oferecer a próxima ação aqui. Se faltar uma informação, pergunte só essa. Encaminhe apenas com preferência explícita por uma pessoa ou uma pendência que exija a equipe.", erro: true }
          : p.ferramentasPermitidas && !p.ferramentasPermitidas.has(c.name)
            ? { texto: "Operação indisponível neste teste. Informe o cliente sem executar a ação.", erro: true }
            : p.somenteConsulta && !consulta
              ? { texto: "Imagem ou figurinha sem texto não autoriza esta ação. Peça confirmação explícita em texto com os detalhes.", erro: true }
              : semHorarioConfirmado
                ? { texto: "A escolha não confere com a última oferta verificada. Consulte a agenda, mostre serviço, barbeiro, data e horários e aguarde a escolha clara do cliente.", erro: true }
                : semPremioConfirmado
                  ? { texto: "Confirme com o cliente se ele quer aplicar o prêmio no atendimento proposto.", erro: true }
                  : semTrocaConfirmada
                  ? { texto: "Mostre nome, preço e data da renovação em mensagem ao cliente. Aguarde a confirmação expressa da troca.", erro: true }
                  : await executar(c.name, c.input, p.ctx).then(r => {
                    if (r.precisaEquipe) impedimentos.add(c.name);
                    else if (!r.erro) impedimentos.delete(c.name);
                    if (operacoesDeAtendimento.has(c.name) && !r.erro) acaoExecutada = true;
                    return r;
                  });
      if (res.passouParaHumano) passouParaHumano = true;
      resultados.push({ type: "tool_result", tool_use_id: c.id, content: res.texto, is_error: res.erro || undefined });
    }
    historico.push({ role: "user", content: resultados });
    if (passouParaHumano) {
      // A transferência já ocorreu. Não chamar novamente o modelo para inventar
      // prazo, reabrir venda ou atrasar a entrada da recepção.
      return { resposta: "Pedi para a equipe continuar por aqui.", historico, passouParaHumano: true, recusado: false, ferramentas: usadas };
    }
  }

  const precisaEncaminhar = !transferencia || acaoExecutada || impedimentos.size > 0 || precisaDeEquipe(assunto, transferencia.agendaExternaAtiva);
  return {
    resposta: precisaEncaminhar ? "Pedi pra equipe conferir esse pedido por aqui." : "Tô por aqui pra seguir contigo. Qual parte do pedido ficou faltando resolver?",
    historico,
    passouParaHumano: precisaEncaminhar,
    recusado: false,
    ferramentas: usadas,
  };
}

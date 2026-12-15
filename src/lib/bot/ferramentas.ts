import { jornadaAceitaLembrete } from "@/lib/convites/confirmar";
import { falhaTecnicaDeAtendimento } from "./triagem-atendimento";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { db } from "@/lib/db";
import { ErroNegocio } from "@/lib/erros";
import { configuracao } from "@/lib/agenda/carregar";
import { horariosDisponiveis } from "@/lib/agenda/consultas";
import { duracaoNoHorario } from "@/lib/agenda/disponibilidade";
import { premioDivulgacaoParaReserva } from "@/lib/jogos/divulgacao-reserva";
import { agendarPeloCliente, cancelarPeloCliente, confirmarPeloCliente, proximosDoCliente, remarcarPeloCliente } from "@/lib/agenda/cliente";
import { enviarAvisosNovoAgendamento } from "@/lib/notificacoes/envio-agendamento";
import { executarAssinatura, FERRAMENTAS_ASSINATURA, NOMES_ASSINATURA } from "./ferramentas-assinatura";
import { executarCrescimento, FERRAMENTAS_CRESCIMENTO, NOMES_CRESCIMENTO } from "./ferramentas-crescimento";
import { executarPagamento, FERRAMENTAS_PAGAMENTO, NOMES_PAGAMENTO } from "./ferramentas-pagamento";
import { executarOperacao, FERRAMENTAS_OPERACAO, NOMES_OPERACAO } from "./ferramentas-operacao";
import { ORIGENS_CLIENTE, zNascimento } from "@/lib/validacao-cliente";
import { dataLocal, hhmmParaMin, instanteLocal, minParaHhmm, minutosLocal, somarDias } from "@/lib/agenda/tempo";
import { atualizarPreferencia, travarPreferencia } from "@/lib/whatsapp/preferencia";
import { orientarRemarcacaoGrupo } from "./remarcacao-grupo";
import { duasVagas } from "./escolha-horario";
import { descreverData, descreverLembrete, resumirReserva } from "./detalhes-agenda";
import { FERRAMENTA_ATENDENTE, transferirComNota, transferirComResumo, type TurnoDeTransferencia } from "./handoff";
export type ContextoBot = {
  conversaId: string;
  telefone: string;
  nomePerfil: string | null;
  textoEntrada?: string | null;
  textoConfirmacaoReserva?: string | null;
  entradaId?: string;
  transferencia?: TurnoDeTransferencia & { agendaExternaAtiva?: boolean; assuntoPendente?: string };
};
export const FERRAMENTAS: Anthropic.Beta.BetaTool[] = [
  {
    name: "listar_servicos",
    description: "Lista os serviços da barbearia com preço, duração e quais barbeiros fazem cada um.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "consultar_horarios",
    description:
      "Retorna até dois horários reais para um serviço numa data. Use antes de oferecer vagas e informe o período e o horário preferido quando o cliente disser.",
    input_schema: {
      type: "object",
      properties: {
        data: { type: "string", description: "Data no formato AAAA-MM-DD" },
        servico_id: { type: "string" },
        barbeiro_id: { type: "string", description: "Opcional: só esse barbeiro" },
        periodo: { type: "string", enum: ["MANHA", "TARDE", "NOITE"] },
        horario_preferido: { type: "string", description: "HH:MM, se o cliente disser um horário específico" },
        servicos_adicionais: { type: "array", items: { type: "string" } },
      },
      required: ["data", "servico_id"],
      additionalProperties: false,
    },
  },
  {
    name: "agendar",
    description:
      "Marca o horário para o cliente desta conversa. Só chame depois que o cliente confirmar serviço, barbeiro, data e hora.",
    input_schema: {
      type: "object",
      properties: {
        servico_id: { type: "string" },
        barbeiro_id: { type: "string" },
        data: { type: "string", description: "AAAA-MM-DD" },
        horario: { type: "string", description: "HH:MM (24h)" },
        nome_cliente: { type: "string", description: "Nome do cliente, obrigatório se ele ainda não tem cadastro" },
        qualquer_barbeiro: { type: "boolean", description: "true se o cliente disse que tanto faz o barbeiro" },
        avulso: { type: "boolean", description: "true só se o cliente aceitou pagar avulso depois que a regra do plano bloqueou" },
        preco_confirmado_centavos: { type: "integer", description: "Obrigatório para horário especial: valor total consultado e aceito pelo cliente, em centavos. Só preencha depois do aceite." },
        servicos_adicionais: { type: "array", items: { type: "string" } },
        usar_premio_roleta: { type: "boolean", description: "Só use true se o cliente confirmou usar o prêmio da campanha neste atendimento." },
      },
      required: ["servico_id", "barbeiro_id", "data", "horario"],
      additionalProperties: false,
    },
  },
  {
    name: "meus_agendamentos",
    description: "Próximos horários marcados do cliente desta conversa (com o id de cada um).",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "cancelar_agendamento",
    description: "Cancela um horário do cliente. Só chame depois que ele confirmar qual horário quer cancelar.",
    input_schema: {
      type: "object",
      properties: { agendamento_id: { type: "string" } },
      required: ["agendamento_id"],
      additionalProperties: false,
    },
  },
  {
    name: "remarcar_agendamento",
    description:
      "Muda data/hora (e opcionalmente o barbeiro) de um horário do cliente, mantendo o serviço. Consulte os horários livres antes e confirme com o cliente. Grupos de serviços recebem orientação para conferir o total no app ou com a equipe.",
    input_schema: {
      type: "object",
      properties: {
        agendamento_id: { type: "string" },
        data: { type: "string", description: "AAAA-MM-DD" },
        horario: { type: "string", description: "HH:MM (24h)" },
        barbeiro_id: { type: "string", description: "Opcional: trocar de barbeiro" },
        avulso: { type: "boolean", description: "true só se o cliente aceitou pagar avulso depois que a regra do plano bloqueou" },
        preco_confirmado_centavos: { type: "integer", description: "Obrigatório para horário especial: valor total consultado e aceito pelo cliente, em centavos. Só preencha depois do aceite." },
      },
      required: ["agendamento_id", "data", "horario"],
      additionalProperties: false,
    },
  },
  {
    name: "salvar_nome",
    description: "Salva ou corrige o nome do cliente desta conversa.",
    input_schema: {
      type: "object",
      properties: { nome: { type: "string" } },
      required: ["nome"],
      additionalProperties: false,
    },
  },
  FERRAMENTA_ATENDENTE,
  {
    name: "confirmar_presenca",
    description: "Confirma que o cliente vai comparecer a um horário marcado (ex.: respondeu SIM ao lembrete). Use o id de meus_agendamentos.",
    input_schema: {
      type: "object",
      properties: { agendamento_id: { type: "string" } },
      required: ["agendamento_id"],
      additionalProperties: false,
    },
  },
  {
    name: "receber_mensagens",
    description: "Liga ou desliga as mensagens automáticas (lembretes e novidades) para este cliente. receber=false quando ele pedir para parar; true se pedir para voltar.",
    input_schema: {
      type: "object",
      properties: { receber: { type: "boolean" } },
      required: ["receber"],
      additionalProperties: false,
    },
  },
  {
    name: "salvar_perfil",
    description: "Salva a data de nascimento e/ou como o cliente conheceu a barbearia. Use só com o que o cliente disse (não invente).",
    input_schema: {
      type: "object",
      properties: {
        data_nascimento: { type: "string", description: "AAAA-MM-DD" },
        origem: { type: "string", enum: ["INDICACAO", "INSTAGRAM", "GOOGLE", "FACHADA", "WHATSAPP", "OUTRO"], description: "FACHADA = passou na frente" },
        origem_detalhe: { type: "string", description: "Ex.: nome de quem indicou" },
      },
      additionalProperties: false,
    },
  },
  ...FERRAMENTAS_ASSINATURA,
  ...FERRAMENTAS_CRESCIMENTO,
  ...FERRAMENTAS_PAGAMENTO,
  ...FERRAMENTAS_OPERACAO,
];
const zData = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const zHora = z.string().regex(/^\d{1,2}:\d{2}$/);
const ENTRADAS = {
  consultar_horarios: z.object({ data: zData, servico_id: z.string(), barbeiro_id: z.string().optional(), periodo: z.enum(["MANHA", "TARDE", "NOITE"]).optional(),
    horario_preferido: zHora.optional(), servicos_adicionais: z.array(z.string()).max(5).optional() }),
  agendar: z.object({ servico_id: z.string(), barbeiro_id: z.string(), data: zData, horario: zHora, nome_cliente: z.string().optional(), qualquer_barbeiro: z.boolean().optional(), avulso: z.boolean().optional(), preco_confirmado_centavos: z.number().int().nonnegative().optional(), usar_premio_roleta: z.boolean().optional(), servicos_adicionais: z.array(z.string()).max(5).optional() }),
  cancelar_agendamento: z.object({ agendamento_id: z.string() }),
  remarcar_agendamento: z.object({ agendamento_id: z.string(), data: zData, horario: zHora, barbeiro_id: z.string().optional(), avulso: z.boolean().optional(), preco_confirmado_centavos: z.number().int().nonnegative().optional() }),
  salvar_nome: z.object({ nome: z.string().trim().min(2).max(60) }),
  chamar_atendente: z.object({ motivo: z.string().max(300), resumo: z.string().max(900).optional() }),
  confirmar_presenca: z.object({ agendamento_id: z.string() }),
  receber_mensagens: z.object({ receber: z.boolean() }),
  salvar_perfil: z.object({ data_nascimento: zNascimento.optional(), origem: z.enum(ORIGENS_CLIENTE).optional(), origem_detalhe: z.string().trim().max(80).optional() }),
};
const reais = (c: number) => `R$ ${(c / 100).toFixed(2).replace(".", ",")}`;
export type ResultadoFerramenta = { texto: string; erro?: boolean; passouParaHumano?: boolean; precisaEquipe?: boolean };
/** Executa uma ferramenta; erros de regra viram texto para o modelo explicar ao cliente. */
export async function executarFerramenta(nome: string, entrada: unknown, ctx: ContextoBot): Promise<ResultadoFerramenta> {
  try {
    return await executar(nome, entrada, ctx);
  } catch (e) {
    if (e instanceof ErroNegocio && e.codigo === "confirmacao_equipe") {
      if (!await transferirComNota(ctx.conversaId, "Agenda em transição: conferir e confirmar o horário no Cash Barber antes de responder ao cliente.", ctx.transferencia)) {
        return { texto: "O atendimento já mudou. Aguarde a próxima mensagem.", erro: true };
      }
      return { texto: `${e.message} A conversa foi encaminhada à equipe. Não confirme reserva, remarcação ou cancelamento.`, passouParaHumano: true };
    }
    if (e instanceof ErroNegocio) return { texto: e.message, erro: true, ...(["limite_faltas", "prazo_alteracao", "comanda_existente"].includes(e.codigo ?? "") && { precisaEquipe: true }) };
    if (e instanceof z.ZodError) return { texto: `Parametros inválidos: ${e.issues.map((i) => i.path.join(".")).join(", ")}`, erro: true };
    console.error(`[bot] ferramenta ${nome} falhou:`, e instanceof Error ? e.name : "Erro");
    return falhaTecnicaDeAtendimento(nome);
  }
}
async function clienteDaConversa(ctx: ContextoBot) {
  return db.cliente.findUnique({ where: { telefone: ctx.telefone } });
}
async function executar(nome: string, entrada: unknown, ctx: ContextoBot): Promise<ResultadoFerramenta> {
  if (NOMES_ASSINATURA.has(nome)) return executarAssinatura(nome, entrada, ctx);
  if (NOMES_CRESCIMENTO.has(nome)) return executarCrescimento(nome, entrada, ctx);
  if (NOMES_PAGAMENTO.has(nome)) return executarPagamento(nome, entrada, ctx);
  if (NOMES_OPERACAO.has(nome)) return executarOperacao(nome, entrada, ctx);
  const cfg = await configuracao();
  switch (nome) {
    case "listar_servicos": {
      const servicos = await db.servico.findMany({
        where: { ativo: true },
        orderBy: [{ ordem: "asc" }, { nome: "asc" }],
        include: { barbeiros: { where: { barbeiro: { ativo: true } }, include: { barbeiro: { select: { id: true, nome: true } } } } },
      });
      return {
        texto: JSON.stringify(
          servicos
            .filter((s) => s.barbeiros.length)
            .map((s) => ({
              servico_id: s.id,
              nome: s.nome,
              preco: reais(s.precoCentavos),
              duracao_min: s.duracaoMin,
              barbeiros: s.barbeiros.map((b) => ({ barbeiro_id: b.barbeiro.id, nome: b.barbeiro.nome })),
            })),
        ),
      };
    }
    case "consultar_horarios": {
      if (cfg.agendaExternaAtiva) return { texto: "A recepção precisa conferir a disponibilidade na agenda atual. Nenhum horário foi oferecido ou reservado.", erro: true };
      const e = ENTRADAS.consultar_horarios.parse(entrada);
      const hoje = dataLocal(Date.now(), cfg.fuso);
      if (e.data < hoje) return { texto: "Essa data já passou.", erro: true };
      if (e.data > somarDias(hoje, cfg.janelaAgendamentoDias)) {
        return { texto: `Só da para agendar até ${cfg.janelaAgendamentoDias} dias à frente.`, erro: true };
      }
      const cliente = await clienteDaConversa(ctx);
      const r = await horariosDisponiveis({ data: e.data, servicoId: e.servico_id, servicosAdicionais: e.servicos_adicionais,
        barbeiroId: e.barbeiro_id, paraCliente: true, clienteId: cliente?.id });
      if (!r.length) return { texto: "Nenhum barbeiro faz esse serviço (confira o servico_id em listar_servicos).", erro: true };
      const horarios = duasVagas(r.flatMap((b) => b.horarios.map(h => ({
        barbeiro_id: b.barbeiroId, nome: b.nome, preco: reais(b.especiaisPorHorario?.[h]?.precoCentavos ?? b.precoCentavos),
        ...(b.especiaisPorHorario?.[h] ? { horario_especial: true, incluido_no_plano: b.especiaisPorHorario[h].peloPlano && b.especiaisPorHorario[h].precoCentavos === 0 } : {}),
        duracao_min: duracaoNoHorario(b, h),
        minuto: minutosLocal(Date.parse(h), cfg.fuso),
      }))), e.periodo, e.horario_preferido ? hhmmParaMin(e.horario_preferido) : undefined);
      const opcoes = horarios.map(({ minuto, ...v }) => ({ ...v, horario: minParaHhmm(minuto) }));
      return { texto: JSON.stringify({ data: e.data, dia: descreverData(e.data), opcoes }) };
    }
    case "agendar": {
      const e = ENTRADAS.agendar.parse(entrada);
      const cliente = await clienteDaConversa(ctx);
      const nome = cliente?.nome.trim() || e.nome_cliente?.trim();
      if (!nome) return { texto: "Cliente sem cadastro: pergunte o nome dele antes de agendar.", erro: true };
      const inicio = new Date(instanteLocal(e.data, hhmmParaMin(e.horario), cfg.fuso));
      if (cliente && !cliente.nome.trim()) await db.cliente.update({ where: { id: cliente.id }, data: { nome } });
      const ag = await agendarPeloCliente({
        premioId: e.usar_premio_roleta ? await premioDivulgacaoParaReserva(cliente?.id, inicio, [e.servico_id, ...(e.servicos_adicionais ?? [])]) : undefined,
        telefone: ctx.telefone, nome, barbeiroId: e.barbeiro_id, servicoId: e.servico_id, servicosAdicionais: e.servicos_adicionais, inicio, origem: "BOT", semPreferencia: e.qualquer_barbeiro, forcarAvulso: e.avulso, precoEsperadoCentavos: e.preco_confirmado_centavos,
      });
      await enviarAvisosNovoAgendamento(ag.id);
      await ligarConversaAoCliente(ctx);
      const det = await db.agendamento.findUniqueOrThrow({
        where: { id: ag.id },
        include: { barbeiro: { select: { nome: true } }, servico: { select: { nome: true } },
          adicionais: { include: { servico: { select: { nome: true } } } } },
      });
      return {
        texto: `Agendado. id=${det.id}; ${[det, ...det.adicionais].map(a => a.servico.nome).join(" + ")} com ${det.barbeiro.nome}, ${descreverData(e.data)} às ${e.horario}; ${e.usar_premio_roleta ? "valor do atendimento antes do prêmio" : "total a pagar"}: ${reais([det, ...det.adicionais].reduce((n, a) => n + a.precoCentavos, 0))}.` +
          descreverLembrete(det, cfg.lembreteMinutosAntes, !!cliente?.aceitaMensagens,
            !!cliente?.aceitaMensagens && await jornadaAceitaLembrete(ctx.conversaId, det).catch(() => false)),
      };
    }
    case "meus_agendamentos": {
      const cliente = await clienteDaConversa(ctx);
      if (!cliente) return { texto: "Cliente ainda não tem cadastro nem horários marcados." };
      const lista = await proximosDoCliente(cliente.id);
      if (!lista.length) return { texto: "Nenhum horário marcado." };
      return {
        texto: JSON.stringify(
          lista.map(a => resumirReserva(a, cfg.fuso)),
        ),
      };
    }
    case "cancelar_agendamento": {
      const e = ENTRADAS.cancelar_agendamento.parse(entrada);
      const cliente = await clienteDaConversa(ctx);
      if (!cliente) return { texto: "Cliente sem horários marcados.", erro: true };
      await cancelarPeloCliente(cliente.id, e.agendamento_id);
      return { texto: "Cancelado." };
    }
    case "remarcar_agendamento": {
      const e = ENTRADAS.remarcar_agendamento.parse(entrada);
      const cliente = await clienteDaConversa(ctx);
      if (!cliente) return { texto: "Cliente sem horários marcados.", erro: true };
      const orientacao = await orientarRemarcacaoGrupo(cliente.id, e.agendamento_id, cfg);
      if (orientacao) return orientacao;
      const inicio = new Date(instanteLocal(e.data, hhmmParaMin(e.horario), cfg.fuso));
      const n = await remarcarPeloCliente(cliente.id, e.agendamento_id, inicio, e.barbeiro_id, e.avulso, ...(e.preco_confirmado_centavos === undefined ? [] : [e.preco_confirmado_centavos]));
      const b = await db.barbeiro.findUniqueOrThrow({ where: { id: n.barbeiroId }, select: { nome: true } });
      return { texto: `Remarcado para ${descreverData(e.data)} às ${e.horario} com ${b.nome}; ${n.assinaturaId && n.precoCentavos === 0 ? "pelo plano" : reais(n.precoCentavos)}.` };
    }
    case "confirmar_presenca": {
      const e = ENTRADAS.confirmar_presenca.parse(entrada);
      const cliente = await clienteDaConversa(ctx);
      if (!cliente) return { texto: "Cliente sem horários marcados.", erro: true };
      const a = await confirmarPeloCliente(cliente.id, e.agendamento_id);
      return { texto: `Confirmado: ${descreverData(dataLocal(a.inicio, cfg.fuso))} às ${minParaHhmm(minutosLocal(a.inicio, cfg.fuso))}.` };
    }
    case "receber_mensagens": {
      const e = ENTRADAS.receber_mensagens.parse(entrada);
      // Um modelo não comprova consentimento: a reativação fica no controle explícito do aplicativo.
      if (e.receber) return { texto: "Para reativar mensagens, use a opção de privacidade em Meus Dados no aplicativo.", erro: true };
      const r = await db.$transaction(async tx => {
        await travarPreferencia(tx, ctx.telefone);
        return atualizarPreferencia(tx, ctx.telefone, false);
      });
      if (!r.count) return { texto: "Preferência registrada para este contato: sem lembretes nem novidades. Para reativar depois, use a privacidade no aplicativo." };
      return { texto: "Pronto: não mandamos mais lembretes nem novidades. Ele ainda pode falar com a gente aqui quando quiser." };
    }
    case "salvar_perfil": {
      const e = ENTRADAS.salvar_perfil.parse(entrada);
      const r = await db.cliente.updateMany({
        where: { telefone: ctx.telefone },
        data: { dataNascimento: e.data_nascimento ?? undefined, origem: e.origem, origemDetalhe: e.origem_detalhe },
      });
      if (!r.count) return { texto: "Cliente sem cadastro ainda: salve o nome ou agende primeiro.", erro: true };
      return { texto: "Salvo." };
    }
    case "salvar_nome": {
      const e = ENTRADAS.salvar_nome.parse(entrada);
      await db.cliente.upsert({ where: { telefone: ctx.telefone }, create: { telefone: ctx.telefone, nome: e.nome }, update: { nome: e.nome } });
      await ligarConversaAoCliente(ctx);
      return { texto: `Nome salvo: ${e.nome}.` };
    }
    case "chamar_atendente": {
      const e = ENTRADAS.chamar_atendente.parse(entrada);
      if (!await transferirComResumo(ctx.conversaId, e.motivo, e.resumo, ctx.transferencia)) {
        return { texto: "O atendimento já mudou. Aguarde a próxima mensagem.", erro: true };
      }
      return { texto: "Conversa passada para a equipe com nota interna. Não prometa prazo e não continue ações ou ofertas.", passouParaHumano: true };
    }
    default:
      return { texto: `Ferramenta desconhecida: ${nome}`, erro: true };
  }
}
async function ligarConversaAoCliente(ctx: ContextoBot) {
  const c = await db.cliente.findUnique({ where: { telefone: ctx.telefone }, select: { id: true } });
  if (c) await db.conversa.update({ where: { id: ctx.conversaId }, data: { clienteId: c.id } });
}

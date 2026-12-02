import { conviteQuentePendente, responderConviteQuente } from "@/lib/convites/aceite-quente";
import { confirmarLembreteConvite } from "@/lib/convites/confirmar";
import { enderecoDoConvite } from "@/lib/convites/link";
import { continuarCampanha } from "@/lib/campanhas/continuacao";
import { contextoLeonelDivulgacao } from "@/lib/jogos/divulgacao-relatorio";
import { registrarEntradaJornadaRoleta } from "@/lib/jogos/jornada-roleta";
import { NOTA_UPSELL, tratarRespostaRoleta } from "./resposta-roleta";
import { urlSite } from "@/lib/dominios";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { contextoDaJornada } from "@/lib/convites/resposta";
import { avisosRecentes } from "./avisos-recentes";
import { continuacaoConviteApp, respostaAoConvite, respostaAoPedidoDeLinkDoApp } from "./convite-app-textos";
import { naFila, temTurnoNaFila } from "@/lib/whatsapp/fila-conversa";
import { contemConviteEntrevista, comandoReservadoEntrevista, processarBotEntrevista, registroSeguroEntrevista } from "./entrevistas";
import { estadoPiloto } from "@/lib/whatsapp/piloto";
import { atendimentoAposPiloto, permitePiloto, recursoPiloto } from "@/lib/whatsapp/piloto-regras";
import type Anthropic from "@anthropic-ai/sdk";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { configuracao } from "@/lib/agenda/carregar";
import { encaminharEntradaBloqueada, enviarNaConversa, registrarEntrada } from "@/lib/whatsapp/conversas";
import { dentroJanela24h, provedorWhatsApp } from "@/lib/whatsapp/canal";
import { entradaCloudSuperada, instanteDaEntradaCloud } from "@/lib/whatsapp/horario-entrada";
import { indicarDigitacaoEvolution } from "@/lib/whatsapp/evolution";
import { telefoneCanonico } from "@/lib/whatsapp/webhook";
import { situacaoDoCliente } from "@/lib/assinaturas/servico";
import { ofertaDezembroEmHomologacao } from "@/lib/oferta-dezembro/config";
import { pediuParar } from "@/lib/automacoes/regras";
import { executarTurno, type Modelo } from "./agente";
import { dividirEmBolhas, tempoDigitando } from "./bolhas";
import { esperarBolha, historicoEntregue, ultimaAtividade } from "./resposta-entregue";
import { contextoDaMensagem, promptSistema } from "./prompt";
import { historicoSemImagens, prepararMidia } from "./multimodal";
import { interpretarEntrada, orientarMidiaIlegivel, type CarregarMidiaEntrada } from "./midia-atendimento";
import type { MidiaRecebida } from "@/lib/whatsapp/midia-tipos";
import type { RespostaWhatsAppDirect } from "@/lib/whatsapp/direct";
import { atualizarPreferencia, travarPreferencia } from "@/lib/whatsapp/preferencia";
import { destinatarioTesteEquipe, destinoTesteIndividual, testeEquipeAtivo, testeIndividualConfigurado } from "@/lib/whatsapp/teste-equipe";
import { identificarEntradaEquipe, tratarEntradaEquipe } from "@/lib/whatsapp/equipe/entrada";
import { tratarEntradaDeProposta } from "@/lib/whatsapp/equipe/remarcacao";
import { OPERACOES_EQUIPE_LEGADAS, OPERACOES_PRIVADAS } from "./ferramentas-operacao";
import { FERRAMENTAS } from "./ferramentas";
import { transferirComNota, transferirComResumo } from "./handoff";
import { pedidoDePessoa, PERGUNTA_DE_TRIAGEM, podeTentarResolver, retomarContexto } from "./triagem-atendimento";

/** Sessao com o modelo reinicia depois desse tempo sem mensagens (ou se ficar longa demais). */
const SESSAO_INATIVA_MS = 3 * 3_600_000;
const SESSAO_MAX_MENSAGENS = 60;
const FERRAMENTAS_TESTE_REATIVACAO = new Set([
  "minha_preferencia_de_atendimento", "listar_servicos", "meus_agendamentos", "listar_planos",
  "minha_assinatura", "link_pagamento_assinatura", "consultar_produto", "minhas_comandas_abertas", "chamar_atendente",
]);
const FERRAMENTAS_ATENDIMENTO = new Set(FERRAMENTAS.map(f => f.name).filter(nome => !OPERACOES_EQUIPE_LEGADAS.has(nome)));

// Entradas e turnos têm FIFO próprio: uma pausa nunca atrasa o registro de PARAR.
const g = globalThis as unknown as { entradaBotAtual?: Map<string, AbortController> };
const entradasAtuais = (g.entradaBotAtual ??= new Map());

export type Entrada = { telefone: string; waId?: string; nomePerfil?: string | null; texto: string | null; wamid?: string; midia?: MidiaRecebida; timestampCloud?: number; whatsappDirect?: true; whatsappAutenticado?: true };
type ConversaRegistrada = NonNullable<Awaited<ReturnType<typeof registrarEntrada>>>;

/** Mensagem que chegou (webhook ou simulador) -> registra, responde com o bot se for o caso. */
export function receberMensagem(e: Entrada, opts: { modelo?: Modelo } = {}): Promise<void> {
  const optOut = !!e.texto && pediuParar(e.texto);
  const audio = e.midia?.tipo === "audio" ? e.midia : undefined;
  let transcricao: ReturnType<typeof prepararMidia> | undefined;
  const carregarMidia = audio ? () => transcricao ??= prepararMidia(audio, e.waId ?? e.telefone) : undefined;
  const atendimento = () => receberMensagemCliente(e, opts, optOut, carregarMidia);
  if (!e.whatsappAutenticado) return atendimento();
  return naFila(`identidade:${e.telefone}`, async () => {
    const equipe = await identificarEntradaEquipe(e, optOut);
    return { turno: equipe ? tratarEntradaEquipe(e, equipe, opts.modelo, carregarMidia).then(tratado => tratado ? undefined : atendimento()) : atendimento() };
  }).then(({ turno }) => turno);
}

function receberMensagemCliente(e: Entrada, opts: { modelo?: Modelo }, optOut: boolean, carregarMidia?: CarregarMidiaEntrada) {
  const aguardavaTurno = temTurnoNaFila(e.telefone);
  const registro = naFila(`entrada:${e.telefone}`, async () => {
    const texto = e.texto ?? "[mensagem que não e texto: áudio, foto, figurinha ou documento]";
    const conversa = await registrarEntrada({ ...e, texto: registroSeguroEntrevista(texto), optOut });
    if (!conversa) return null; // Duplicata não interrompe a resposta original.
    if (!optOut && e.timestampCloud !== undefined && entradaCloudSuperada(e.timestampCloud, conversa.ultimaEntradaEm)) return null;
    entradasAtuais.get(e.telefone)?.abort();
    const controle = new AbortController();
    entradasAtuais.set(e.telefone, controle);
    return { conversa, controle };
  });
  return naFila(e.telefone, async () => {
    const entrada = await registro;
    if (!entrada) return;
    try {
      // O turno anterior pode ter atualizado sessão ou transferido para a equipe.
      const conversa = aguardavaTurno ? await db.conversa.findUniqueOrThrow({ where: { id: entrada.conversa.id } }) : entrada.conversa;
      await processar(e, opts, conversa, optOut, entrada.controle.signal, carregarMidia);
    } finally {
      if (entradasAtuais.get(e.telefone) === entrada.controle) entradasAtuais.delete(e.telefone);
    }
  });
}

async function processar(e: Entrada, opts: { modelo?: Modelo }, conversa: ConversaRegistrada, optOut: boolean, sinal: AbortSignal, carregarMidia?: CarregarMidiaEntrada) {
  const inicioTurno = new Date();
  const transferencia = { entradaId: e.wamid, ultimaEntradaEm: conversa.ultimaEntradaEm, recusaAutomaticas: conversa.recusaAutomaticas };
  const transferir = (nota: string) => !sinal.aborted && transferirComNota(conversa.id, nota, transferencia);
  const respostaDirect: RespostaWhatsAppDirect | undefined = e.whatsappDirect && e.waId && e.timestampCloud
    ? { waId: e.waId, timestamp: e.timestampCloud } : undefined;
  const responder = (mensagem: string, opcoes: Parameters<typeof enviarNaConversa>[3] = {}) =>
    enviarNaConversa(conversa.id, mensagem, "BOT", { ...opcoes, ...(respostaDirect && { respostaDirect }) });
  const texto = e.texto ?? "[mensagem que não e texto: áudio, foto, figurinha ou documento]";
  const testeEquipe = await destinatarioTesteEquipe(conversa.telefone);
  const testeIndividual = testeEquipe && testeIndividualConfigurado();
  const encaminhar = async (nota = "A equipe da Black pode continuar o atendimento por aqui.") => {
    if (!optOut && !sinal.aborted && conversa.estado === "BOT") await encaminharEntradaBloqueada(conversa.id, nota);
  };
  if (e.timestampCloud !== undefined) {
    const enviadaEm = instanteDaEntradaCloud(e.timestampCloud);
    if (enviadaEm?.getTime() !== conversa.ultimaEntradaEm?.getTime()) return;
    if (!dentroJanela24h(enviadaEm)) return encaminhar();
    if (e.whatsappDirect && (!respostaDirect || !conversa.whatsappDirect)) return;
  }
  const quarentena = quarentenaRestauracao();
  const roleta = !testeEquipe && !sinal.aborted && !quarentena && e.midia?.tipo !== "audio"
    ? await registrarEntradaJornadaRoleta(conversa, e.texto, optOut) : null;
  if ((quarentena || testeEquipeAtivo() || process.env.WHATSAPP_ENVIOS_BLOQUEADOS === "true") && !testeEquipe) {
    return encaminhar(roleta?.tipo === "UPSELL" ? NOTA_UPSELL : undefined);
  }
  if (e.whatsappAutenticado && await tratarEntradaDeProposta(e, conversa, optOut, sinal, resposta => responder(resposta, { respostaAtendimento: true }))) return;
  const estadoAtual = () => db.conversa.findUnique({ where: { id: conversa.id }, select: { estado: true, ultimaEntradaEm: true, recusaAutomaticas: true } });
  const aindaComBot = async () => {
    if (sinal.aborted || (testeIndividual && !destinoTesteIndividual())) return false;
    const atual = await estadoAtual();
    return !sinal.aborted && atual?.estado === "BOT" && atual.ultimaEntradaEm?.getTime() === conversa.ultimaEntradaEm?.getTime() && !(atual.recusaAutomaticas && !conversa.recusaAutomaticas);
  };
  const piloto = await estadoPiloto();
  const modoAtendimento = atendimentoAposPiloto(piloto);
  if (!testeEquipe && (piloto || recursoPiloto())) {
    if (piloto?.ativo) {
      if (optOut) return;
      if (!permitePiloto(piloto, conversa.telefone, "ENTREVISTA_PILOTO") || conversa.estado === "HUMANO") return encaminhar();
      const r = await processarBotEntrevista({ conversaId: conversa.id, telefone: conversa.telefone }, texto);
      if (r.resposta) await responder(r.resposta, { entrevistaPiloto: true });
      return; // Não existe fallback para modelo ou ferramentas operacionais no piloto.
    }
    if (!modoAtendimento) return encaminhar();
  }
  const entrevistaAtiva = !testeEquipe && !modoAtendimento && process.env.RECRUTAMENTO_ENTREVISTAS_WHATSAPP_ATIVO === "true";
  const cfgEntrevista = entrevistaAtiva ? await configuracao() : null;
  if (cfgEntrevista && !cfgEntrevista.botAtivo) return encaminhar();
  // Uma sessão de entrevista existente não cai no modelo geral se o canal for desligado.
  if (conversa.estado !== "HUMANO" && !entrevistaAtiva && !contemConviteEntrevista(texto) && !comandoReservadoEntrevista(texto)) {
    if (await db.entrevistaRecrutamento.findUnique({ where: { conversaId: conversa.id }, select: { id: true } })) return;
  }
  if (e.texto && conversa.estado !== "HUMANO" && (contemConviteEntrevista(e.texto) || comandoReservadoEntrevista(e.texto) || entrevistaAtiva)) {
    if (modoAtendimento || testeEquipe) return;
    const entrevista = await processarBotEntrevista({ conversaId: conversa.id, telefone: conversa.telefone }, e.texto);
    if (entrevista.tratado) {
      if (entrevista.resposta && entrevistaAtiva) await responder(entrevista.resposta);
      return;
    }
  }
  const cfg = cfgEntrevista ?? await configuracao();
  if (!cfg.botAtivo && !testeIndividual) return encaminhar();
  if (conversa.estado === "HUMANO") return;
  if (await tratarRespostaRoleta(conversa, roleta, e.midia ? null : e.texto, aindaComBot, encaminhar, respostaDirect)) return;
  if (!respostaDirect && !testeEquipe && !optOut && e.texto && !e.midia && !sinal.aborted) {
    const campanha = await continuarCampanha(conversa, e.texto, aindaComBot);
    if (campanha === "equipe") return encaminhar("Conferir a resposta à campanha e continuar o atendimento.");
    if (campanha) return;
  }
  if (!testeEquipe && process.env.WHATSAPP_ATENDIMENTO_IA_PAGA !== "true" && process.env.WHATSAPP_ATENDIMENTO_APOS_PILOTO !== "true") return encaminhar();

  // "PARAR": desliga as mensagens automaticas na hora, sem passar pelo modelo.
  if (optOut) {
    await responder("Pronto! Não vou mais mandar lembretes nem novidades. Se precisar marcar, é só chamar aqui. 🙂", { respostaAtendimento: true });
    return;
  }

  if (conversa.conviteApp === "ENCERRADO" && conversa.clienteId && !e.midia && !sinal.aborted && await confirmarLembreteConvite(conversa.id, conversa.clienteId, texto, cfg.fuso, respostaDirect)) return;
  const conviteQuente = await conviteQuentePendente(conversa);
  const esperaAceiteDoLink = !!conviteQuente;
  const tratarAceiteQuente = (entrada: string) => conviteQuente && responderConviteQuente(conversa, conviteQuente, entrada, aindaComBot, testeEquipe, {
    entradaCloud: e.timestampCloud !== undefined,
    respostaDirect: e.whatsappAutenticado ? respostaDirect : undefined,
    enviar: (mensagem, previaRoleta) => responder(mensagem, { respostaAtendimento: true, pararSeHumano: true, previaRoleta }),
  });
  if (!e.midia && !sinal.aborted && await tratarAceiteQuente(texto)) return;
  const respondeuConvite = !esperaAceiteDoLink && conversa.conviteApp === "AGUARDANDO" && !conversa.recusaAutomaticas && !sinal.aborted &&
    (await db.conversa.updateMany({
      where: { id: conversa.id, conviteApp: "AGUARDANDO", estado: "BOT", recusaAutomaticas: false, ultimaEntradaEm: conversa.ultimaEntradaEm },
      data: { conviteApp: "ENCERRADO" },
    })).count === 1;
  const jornada = (respondeuConvite || conversa.conviteApp === "ENCERRADO") ? await db.jornadaConviteApp.findUnique({ where: { conversaId: conversa.id } }) : null;
  const endereco = jornada ? enderecoDoConvite(jornada.token) : undefined;
  const contextoConvite = await contextoDaJornada(jornada, conversa.ultimaEntradaEm, texto, sinal);
  if (jornada && respondeuConvite) await db.jornadaConviteApp.update({ where: { conversaId: conversa.id }, data: { respostaEm: new Date(), proximaEm: null } });
  const bolhasDiretas = e.midia || esperaAceiteDoLink ? null : respondeuConvite
    ? respostaAoConvite(texto, endereco) ?? respostaAoPedidoDeLinkDoApp(texto, endereco)
    : respostaAoPedidoDeLinkDoApp(texto);
  const respostaDireta = bolhasDiretas?.join("\n\n");
  // A autorização de IA é independente do estado do piloto e do bot geral.
  if (!respostaDireta && !testeEquipe && process.env.WHATSAPP_ATENDIMENTO_IA_PAGA !== "true") {
    if (!await transferir("Atendimento encaminhado para a equipe; IA paga desativada.")) return;
    await responder(respondeuConvite || esperaAceiteDoLink ? "A equipe da Black vai continuar contigo por aqui." : `Opa! A equipe da Black vai te ajudar por aqui. Se quiser marcar, dá pra acessar ${urlSite()}/c/agendar. 🙂`, { respostaAtendimento: true });
    return;
  }

  const { textoCliente, imagem, falhou, audioTranscrito } = await interpretarEntrada(e, conversa.id, carregarMidia);
  const orientacao = await orientarMidiaIlegivel(conversa.id, e.wamid, textoCliente, falhou);
  if (orientacao) {
    if (!await aindaComBot() || (orientacao.nota && !await transferir(orientacao.nota))) return;
    await responder(orientacao.mensagem, { respostaAtendimento: true });
    return;
  }
  if (audioTranscrito && pediuParar(audioTranscrito)) {
    await db.$transaction(async (tx) => {
      await travarPreferencia(tx, conversa.telefone);
      await atualizarPreferencia(tx, conversa.telefone, false);
    });
    await responder("Pronto, desativei os lembretes e novidades para você.", { respostaAtendimento: true });
    return;
  }
  if (!await aindaComBot()) return;
  if (e.midia?.tipo === "audio" && !testeEquipe && !sinal.aborted && await tratarRespostaRoleta(conversa,
    await registrarEntradaJornadaRoleta(conversa, textoCliente, false), textoCliente, aindaComBot, encaminhar, respostaDirect)) return;
  if (audioTranscrito && !sinal.aborted && await tratarAceiteQuente(audioTranscrito)) return;

  const agora = Date.now();
  const sessaoValida =
    conversa.sessaoInicioEm &&
    (!testeIndividual || +conversa.sessaoInicioEm >= Date.parse(process.env.WHATSAPP_ATENDIMENTO_TESTE_ATE ?? "") - 2 * 3_600_000) &&
    conversa.ultimaEntradaEm &&
    Array.isArray(conversa.sessao) &&
    conversa.sessao.length < SESSAO_MAX_MENSAGENS &&
    (ofertaDezembroEmHomologacao() || !JSON.stringify(conversa.sessao).includes("/c/dezembro-gratis")) &&
    agora - (await ultimaAtividade(conversa.id)) < SESSAO_INATIVA_MS;
  const historico = sessaoValida ? (conversa.sessao as unknown as Anthropic.Beta.BetaMessageParam[]) : [];
  const cliente = await db.cliente.findUnique({ where: { telefone: conversa.telefone }, select: { id: true, nome: true } });
  const sit = cliente && !testeIndividual && !respostaDireta ? await situacaoDoCliente(cliente.id) : null;
  const plano = sit?.assinatura.ofertaDezembro ? (ofertaDezembroEmHomologacao() ? "Dezembro Grátis (contrato de homologação; consulte as datas no app)" : "precisa ser conferido pela equipe") : sit
    ? `${sit.assinatura.plano.nome} (${sit.assinatura.status === "PENDENTE" ? "aguardando o primeiro pagamento" : sit.valida ? (sit.assinatura.status === "ATRASADA" ? "ativo, com mensalidade atrasada" : "ativo e em dia") : "suspenso por mensalidade atrasada"}${sit.assinatura.plano.descontoExtrasPct ? `; ${sit.assinatura.plano.descontoExtrasPct}% de desconto em avulsos e serviços fora do plano` : ""})`
    : null;
  const retomada = respostaDireta ? { repetiu: false, contexto: "", assunto: "" } : await retomarContexto(conversa.id, e.wamid, !historico.length, agora);
  const triagem = respostaDireta ? undefined : pedidoDePessoa(textoCliente, retomada.repetiu);
  if (triagem === "transferir" && (!await aindaComBot() || !await transferirComResumo(conversa.id, "Cliente pediu atendimento humano.", textoCliente.slice(0, 350), transferencia))) return;
  const respostaSemModelo = respostaDireta ?? (triagem === "perguntar" && !podeTentarResolver(retomada.assunto, false) ? PERGUNTA_DE_TRIAGEM : triagem === "transferir" ? "Pedi para a equipe continuar por aqui." : undefined);
  let resultado;
  try {
    const sistema = promptSistema(testeIndividual ? { ...cfg, agendaExternaAtiva: true } : cfg);
    resultado = respostaSemModelo ? {
      resposta: respostaSemModelo, ferramentas: [], recusado: false, passouParaHumano: triagem === "transferir",
      historico: [...historico, { role: "user" as const, content: textoCliente }, { role: "assistant" as const, content: respostaSemModelo }],
    } : await executarTurno({
      sistema: testeIndividual
        ? sistema + "\nNo teste individual, resolva dúvidas com as ferramentas de consulta disponíveis. Pedidos de reserva, alteração de plano ou emissão de cobrança ficam com a equipe."
        : sistema,
      historico,
      contexto: contextoDaMensagem({
        agora, fuso: cfg.fuso, inicioDeSessao: historico.length === 0,
        janelaDias: cfg.janelaAgendamentoDias, cliente: cliente?.nome.trim() ? cliente : null, nomePerfil: conversa.nomePerfil,
        plano: testeIndividual ? undefined : plano,
        respondeuConviteApp: respondeuConvite, esperaAceiteDoLink,
        ...contextoConvite,
        avisos: await avisosRecentes(conversa.id, agora),
      }) + retomada.contexto + await contextoLeonelDivulgacao(conversa.clienteId, texto),
      texto: registroSeguroEntrevista(textoCliente),
      imagem,
      somenteConsulta: !!e.midia && e.midia.tipo !== "audio" && !e.texto?.trim(),
      ferramentasPermitidas: testeIndividual ? FERRAMENTAS_TESTE_REATIVACAO : FERRAMENTAS_ATENDIMENTO,
      podeContinuar: aindaComBot,
      ctx: { conversaId: conversa.id, telefone: conversa.telefone, nomePerfil: conversa.nomePerfil, textoEntrada: e.texto, textoConfirmacaoReserva: audioTranscrito, entradaId: e.wamid, transferencia: { ...transferencia, agendaExternaAtiva: testeIndividual || cfg.agendaExternaAtiva, assuntoPendente: retomada.assunto } },
      modelo: opts.modelo,
    });
  } catch (err) {
    console.error("[bot] falha ao chamar o modelo:", err instanceof Error ? err.name : "Erro");
    if (!await aindaComBot() || !await transferir("Bot indisponível. Conferir o pedido e o histórico antes de executar qualquer ação.")) return;
    await responder("Opa! Tive um problema aqui. Já chamei alguém da equipe para te responder. 🙏", { respostaAtendimento: true });
    return;
  }

  const modeloIndicouApp = respondeuConvite && !resultado.passouParaHumano && resultado.resposta.trim() === "[CONVITE_APP]";
  const bolhasConvite = modeloIndicouApp ? continuacaoConviteApp(endereco) : bolhasDiretas;
  if (modeloIndicouApp && bolhasConvite) {
    resultado.historico = historicoEntregue(resultado.historico, resultado.resposta, []);
    resultado.resposta = bolhasConvite.join("\n\n");
  }
  const turnoPrivado = resultado.ferramentas.some(nome => OPERACOES_PRIVADAS.has(nome));
  const sessaoDoTurno = (enviadas: string[]) => (turnoPrivado ? [] : historicoEntregue(resultado.historico, resultado.resposta, enviadas)) as unknown as Prisma.InputJsonValue;
  if (resultado.interrompido || sinal.aborted || (!resultado.passouParaHumano && !await aindaComBot())) {
    // Guarda inclusive resultados já executados, sem reabrir estado ou preferências.
    await db.conversa.update({ where: { id: conversa.id }, data: {
      sessao: sessaoDoTurno([]),
      sessaoInicioEm: historico.length ? conversa.sessaoInicioEm : new Date(),
    } });
    return;
  }

  if (resultado.recusado) {
    if (!await transferir("O modelo recusou responder essa mensagem.")) return;
    await db.conversa.update({ where: { id: conversa.id }, data: { sessao: (turnoPrivado ? [] : historicoSemImagens(resultado.historico)) as unknown as Prisma.InputJsonValue } });
    await responder("Vou pedir para alguém da equipe te responder, tudo bem? 🙂", { respostaAtendimento: true });
    return;
  }

  if (resultado.passouParaHumano && (await estadoAtual())?.estado === "BOT" && !await transferir("Confira o pedido e continue o atendimento.")) return;
  await db.conversa.update({
    where: { id: conversa.id },
    data: {
      sessao: sessaoDoTurno([]),
      sessaoInicioEm: historico.length ? conversa.sessaoInicioEm : new Date(),
    },
  });
  const podeEnviar = async () => {
    if (sinal.aborted) return false;
    const atual = await db.conversa.findUnique({ where: { id: conversa.id }, select: { estado: true, recusaAutomaticas: true, ultimaEntradaEm: true } });
    if (!atual || atual.estado !== (resultado.passouParaHumano ? "HUMANO" : "BOT")) return false;
    if (atual.ultimaEntradaEm?.getTime() !== conversa.ultimaEntradaEm?.getTime() || (atual.recusaAutomaticas && !conversa.recusaAutomaticas)) return false;
    const equipeAgora = await destinatarioTesteEquipe(conversa.telefone);
    if ((testeEquipeAtivo() || process.env.WHATSAPP_ENVIOS_BLOQUEADOS === "true") && !equipeAgora) return false;
    if (!equipeAgora && process.env.WHATSAPP_ATENDIMENTO_IA_PAGA !== "true" &&
        !(respostaDireta && process.env.WHATSAPP_ATENDIMENTO_APOS_PILOTO === "true")) return false;
    const pilotoAgora = await estadoPiloto();
    if (!equipeAgora && (pilotoAgora || recursoPiloto()) && !atendimentoAposPiloto(pilotoAgora)) return false;
    if (!testeIndividual && !(await configuracao()).botAtivo) return false;
    if (resultado.passouParaHumano) {
      const equipe = await db.mensagem.findMany({ where: { conversaId: conversa.id, autor: "EQUIPE", criadoEm: { gte: inicioTurno } }, take: 1, select: { id: true } });
      if (equipe.length) return false;
    }
    return !sinal.aborted;
  };
  const bolhas = bolhasConvite ?? dividirEmBolhas(resultado.resposta);
  const enviadas: string[] = [];
  const destino = conversa.waId && telefoneCanonico(conversa.waId) === conversa.telefone ? conversa.waId : conversa.telefone;
  for (const bolha of bolhas) {
    if (!await podeEnviar()) return;
    // A espera fica local e cancelável; o provedor não recebe uma entrega atrasada irrevogável.
    const provedor = respostaDirect ? "cloud" : provedorWhatsApp();
    const atraso = tempoDigitando(bolha);
    if (provedor === "evolution") void indicarDigitacaoEvolution(destino, atraso, sinal).catch(() => {});
    if (provedor !== "simulador" && !await esperarBolha(atraso, sinal)) return;
    if (!await podeEnviar()) return;
    const envio = await responder(bolha, { digitandoMs: 0, respostaAtendimento: true, ...(bolhasConvite ? { pararSeHumano: true } : {}) });
    if (!envio.ok || (bolhasConvite && provedor !== "simulador" && !envio.wamid)) return;
    if (respondeuConvite && jornada && bolha === endereco) await db.jornadaConviteApp.updateMany({ where: { conversaId: conversa.id, parouEm: null }, data: {
      linkId: envio.mensagemId, proximaEm: new Date(Date.now() + 86_400_000),
    } });
    enviadas.push(bolha);
    await db.conversa.update({ where: { id: conversa.id }, data: { sessao: sessaoDoTurno(enviadas) } });
  }
}

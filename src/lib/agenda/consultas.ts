import { db } from "@/lib/db";
import { carregarDia, configuracao, limitesDoDia, servicoDoBarbeiro } from "./carregar";
import { opcoesLivres } from "./disponibilidade";
import { carregarContextoPreco } from "@/lib/assinaturas/agenda";
import { cotarServicos } from "./cotacao";
import { carregarAgendaNatal } from "./natal-2026";
import { ocupacaoCadeira } from "./cadeiras";
import { erroDuracao } from "./encaixes-regras";
import { ErroNegocio } from "@/lib/erros";
import { somarDias } from "./tempo";
import { checarConfirmacaoAutomatica, checarTransicaoNaReserva, type AgendaApp } from "./transicao";
import { comprovarConsultaEsperaSite } from "./consulta-espera";

/** Tudo que a tela de agenda precisa para desenhar um dia (ou varios, na semana). */
export async function agendaDoPeriodo(dataInicial: string, dias: number, filtroBarbeiroId?: string) {
  const cfg = await configuracao();
  const barbeiros = await db.barbeiro.findMany({
    where: { ativo: true, ...(filtroBarbeiroId ? { id: filtroBarbeiroId } : {}) },
    orderBy: [{ ordem: "asc" }, { nome: "asc" }],
    select: { id: true, nome: true, cor: true, fotoVersao: true },
  });
  const ids = barbeiros.map((b) => b.id);
  const inicio = limitesDoDia(dataInicial, cfg.fuso).inicio;
  const fim = limitesDoDia(somarDias(dataInicial, dias - 1), cfg.fuso).fim;

  const [agendamentos, porDia] = await Promise.all([
    db.agendamento.findMany({
      where: {
        barbeiroId: { in: ids },
        status: { not: "CANCELADO" },
        OR: [{ adicionalDeId: null }, { ocupaAgenda: true }],
        inicio: { lt: new Date(fim) },
        fim: { gt: new Date(inicio) },
      },
      include: {
        cliente: { select: { id: true, nome: true, telefone: true, observacoes: true } },
        servico: { select: { id: true, nome: true, minimoDuracaoMin: true } },
        cadeira: { select: { id: true, nome: true } },
        antecipado: { select: { status: true } },
        itemComanda: { select: { comanda: { select: {
          status: true, _count: { select: { pagamentos: { where: { OR: [{ status: "PAGO" }, { estornadoEm: { not: null } }] } } } },
        } } } },
        premiosGanhos: { where: { status: "RESERVADO" }, select: { rotulo: true, codigo: true } },
        adicionais: { where: { status: { not: "CANCELADO" }, ocupaAgenda: false }, select: { precoCentavos: true, assinaturaId: true, servico: { select: { nome: true } } } },
      },
      orderBy: { inicio: "asc" },
    }),
    Promise.all(
      Array.from({ length: dias }, (_, i) => somarDias(dataInicial, i)).map(async (data) => ({
        data,
        mapa: await carregarDia(data, ids, { fuso: cfg.fuso }),
      })),
    ),
  ]);

  return {
    fuso: cfg.fuso,
    granularidadeMin: cfg.granularidadeMin,
    intervaloEntreClientesMin: cfg.intervaloEntreClientes,
    barbeiros,
    agendamentos: agendamentos.map((a) => ({
      id: a.id,
      barbeiroId: a.barbeiroId,
      cadeiraId: a.cadeiraId,
      cadeira: a.cadeira,
      inicio: a.inicio.toISOString(),
      fim: a.fim.toISOString(),
      status: a.status,
      origem: a.origem,
      adicionalDeId: a.adicionalDeId,
      ocupaAgenda: a.ocupaAgenda,
      precoCentavos: a.precoCentavos,
      totalServicosCentavos: a.precoCentavos + a.adicionais.reduce((total, item) => total + item.precoCentavos, 0),
      coberturaPlano: [a, ...a.adicionais].every(item => item.assinaturaId) ? "TOTAL" : [a, ...a.adicionais].some(item => item.assinaturaId) ? "PARCIAL" : "NENHUMA",
      observacao: a.observacao,
      semPreferencia: a.semPreferencia,
      cliente: a.cliente,
      servico: a.servico,
      assinante: a.assinaturaId !== null,
      pagoAntes: a.antecipado?.status === "PAGO",
      caixaRegistrado: a.itemComanda?.comanda.status === "FECHADA" ||
        (a.itemComanda?.comanda.status === "ABERTA" && a.itemComanda.comanda._count.pagamentos > 0),
      premios: a.premiosGanhos,
      adicionais: a.adicionais.map((x) => x.servico.nome),
    })),
    dias: porDia.map(({ data, mapa }) => ({
      data,
      barbeiros: [...mapa.values()].map((d) => ({
        barbeiroId: d.barbeiroId,
        janelas: d.janelas.map((j) => ({ inicio: new Date(j.inicio).toISOString(), fim: new Date(j.fim).toISOString() })),
        bloqueios: d.bloqueios.map((b) => ({
          id: b.id,
          motivo: b.motivo,
          inicio: new Date(b.inicio).toISOString(),
          fim: new Date(b.fim).toISOString(),
        })),
      })),
    })),
  };
}

/**
 * Horarios livres para um servico numa data. Base do bot (Fase 2), do site do
 * cliente e do formulario de encaixe. `paraCliente` aplica antecedencia minima.
 */
export async function horariosDisponiveis(p: {
  data: string;
  servicoId: string;
  servicosAdicionais?: string[];
  barbeiroId?: string;
  paraCliente: boolean;
  /** Identidade injetada pela API autenticada, não por parâmetros públicos. */
  app?: AgendaApp;
  agruparCortes?: boolean;
  /** Cliente selecionado pela equipe ou identificado pelo número no bot. */
  clienteId?: string;
  /** Consulta interna de uma espera SITE ativa e persistida; nunca autoriza reserva. */
  esperaId?: string;
  duracaoMin?: number;
  cadeiraId?: string | null;
  /** Apenas a rota autenticada fornece o ID do próprio atendimento ao remarcar. */
  ignorarAgendamentoId?: string;
  ignorarUsos?: string[];
}) {
  const cfg = await configuracao();
  if (p.app) await db.$transaction(tx => checarTransicaoNaReserva(tx, p.app));
  const clienteDaEspera = p.esperaId ? await comprovarConsultaEsperaSite(p.esperaId, p) : undefined;
  if (p.paraCliente && !p.app && !p.esperaId) checarConfirmacaoAutomatica(cfg);
  const barbeiros = await db.barbeiro.findMany({
    where: { ativo: true, ...(p.barbeiroId ? { id: p.barbeiroId } : {}), servicos: { some: { servicoId: p.servicoId } } },
    orderBy: [{ ordem: "asc" }, { nome: "asc" }],
    select: { id: true, nome: true, cadeiraId: true },
  });
  const mapa = await carregarDia(p.data, barbeiros.map((b) => b.id), { fuso: cfg.fuso, ...(p.ignorarAgendamentoId ? { ignorarAgendamentoId: p.ignorarAgendamentoId } : {}) });
  const agora = Date.now();
  // A equipe também registra atendimentos que já aconteceram. Bot e cliente
  // continuam respeitando a antecedência; expediente e conflitos valem para todos.
  const naoAntesDe = p.paraCliente ? agora + cfg.antecedenciaMinimaMin * 60_000 : -Infinity;
  const clienteId = p.app?.clienteId ?? clienteDaEspera ?? p.clienteId;
  const ignorarUsos = p.ignorarUsos ?? (p.ignorarAgendamentoId ? [p.ignorarAgendamentoId] : []);
  let contextoPreco: ReturnType<typeof carregarContextoPreco> | undefined;

  const out = [];
  for (const b of barbeiros) {
    const sb = await servicoDoBarbeiro(b.id, p.servicoId);
    if (!sb) continue;
    const adicionais = await Promise.all((p.servicosAdicionais ?? []).map((id) => servicoDoBarbeiro(b.id, id)));
    if (!adicionais.every((a) => a !== null)) continue;
    const servicos = [sb, ...adicionais];
    const dia = mapa.get(b.id)!;
    const manual = p.paraCliente ? undefined : p.duracaoMin;
    const duracao = manual ?? servicos.reduce((n, s) => n + s.duracaoMin, 0);
    const varia = manual === undefined && servicos.some(s => s.duracaoPlanoMin != null && s.duracaoPlanoMin !== s.duracaoMin);
    // A grade do app agrupa o corte individual; combos e outros serviços mantêm a grade geral.
    const duracoesDeCorte = [30, 40];
    const agruparPorDuracao = p.agruparCortes && servicos.length === 1
      && /^(corte|corte de cabelo)$/i.test(sb.servico.nome.trim())
      && duracoesDeCorte.includes(duracao) && duracoesDeCorte.includes(sb.duracaoPlanoMin ?? duracao);
    const natal = await carregarAgendaNatal(cfg, b.id, p.data, cfg.fuso, ignorarUsos);
    const contexto = clienteId && (varia || natal) ? await (contextoPreco ??= carregarContextoPreco(clienteId, ignorarUsos)) : null;
    const erro = erroDuracao(duracao, sb.minimoDuracaoMin);
    if (!contexto && erro) throw new ErroNegocio(erro);
    const cadeiraId = p.paraCliente || p.cadeiraId === undefined ? b.cadeiraId : p.cadeiraId;
    const cadeira = cadeiraId ? await ocupacaoCadeira(cadeiraId, limitesDoDia(p.data, cfg.fuso), db, p.ignorarAgendamentoId) : [];
    const opcoes = opcoesLivres({
      janelas: dia.janelas,
      bloqueios: dia.bloqueios,
      agendamentos: [...dia.agendamentos, ...cadeira.map(a => ({ inicio: +a.inicio, fim: +a.fim }))],
      duracaoMin: contexto ? inicio => {
        const { duracaoMin } = cotarServicos(servicos, { contexto, barbeiroId: b.id, inicio, fuso: cfg.fuso, aceitarBloqueio: true, natal });
        return erroDuracao(duracaoMin, sb.minimoDuracaoMin) ? 0 : duracaoMin;
      } : duracao,
      granularidadeMin: cfg.granularidadeMin,
      intervaloEntreClientesMin: cfg.intervaloEntreClientes,
      naoAntesDe,
      agruparPorDuracao,
    });
    const duracaoMin = opcoes[0]?.duracaoMin ?? duracao;
    const horarios = opcoes.map(o => new Date(o.inicio).toISOString());
    const duracoesPorHorario: Record<string, number> = {};
    opcoes.forEach((o, i) => { if (o.duracaoMin !== duracaoMin) duracoesPorHorario[horarios[i]] = o.duracaoMin; });
    const especiaisPorHorario: Record<string, { precoCentavos: number; peloPlano: boolean }> = {};
    if (natal) opcoes.forEach((opcao, i) => {
      const cotacao = cotarServicos(servicos, { contexto, barbeiroId: b.id, inicio: opcao.inicio, fuso: cfg.fuso, aceitarBloqueio: true, natal });
      if (cotacao.itens.some(item => item.agendaEspecial)) especiaisPorHorario[horarios[i]] = {
        precoCentavos: cotacao.precoCentavos, peloPlano: cotacao.itens.every(item => item.assinaturaId),
      };
    });
    out.push({
      ...(Object.keys(especiaisPorHorario).length ? { especiaisPorHorario } : {}),
      barbeiroId: b.id,
      nome: b.nome,
      duracaoMin,
      minimoDuracaoMin: sb.minimoDuracaoMin,
      precoCentavos: sb.precoCentavos + adicionais.reduce((s, a) => s + (a?.precoCentavos ?? 0), 0),
      horarios,
      ...(Object.keys(duracoesPorHorario).length ? { duracoesPorHorario } : {}),
    });
  }
  return out;
}

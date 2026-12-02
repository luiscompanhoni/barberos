/**
 * Acoes do proprio cliente (bot do WhatsApp e area do cliente no site).
 * Mesmas regras da equipe (expediente, bloqueios, sem sobreposicao) mais as de
 * autoatendimento: antecedencia minima, janela de dias, prazo para cancelar e
 * limite de agendamentos futuros.
 */
import { premioFinanceiro } from "@/lib/jogos/tipos";
import { aoCancelarHorario } from "./antecipado";
import type { OrigemAgendamento } from "@prisma/client";
import { db } from "@/lib/db";
import { auditar } from "@/lib/auditoria";
import { ErroNegocio, naoEncontrado } from "@/lib/erros";
import { publicar } from "@/lib/eventos";
import { carregarContextoPreco } from "@/lib/assinaturas/agenda";
import { configuracao, servicoDoBarbeiro } from "./carregar";
import { cotarServicos } from "./cotacao";
import { carregarAgendaNatal } from "./natal-2026";
import { conflitoHorario, criarAgendamento, travarBarbeiro, validarEncaixe } from "./agendamentos";
import { validarCadeira } from "./cadeiras";
import { grupoTemComanda } from "./grupo-comanda";
import { dataLocal } from "./tempo";
import { checarTransicaoNaReserva } from "./transicao";
import { travarClienteAgenda, type TitularAgenda } from "./cliente-identidade";
import { conferirSemReservaAdicional } from "./reservas-adicionais";
import { premioReservadoFinanceiro, conferirAntecipadoParaRemarcar } from "./antecipado-grupo";

const MIN = 60_000;
const ATIVOS_FUTUROS = ["MARCADO", "CONFIRMADO"] as const;

export async function proximosDoCliente(clienteId: string) {
  const horarios = await db.agendamento.findMany({
    where: { clienteId, adicionalDeId: null, status: { in: [...ATIVOS_FUTUROS] }, fim: { gt: new Date() } },
    include: { premiosGanhos: premioReservadoFinanceiro, barbeiro: { select: { id: true, nome: true, cor: true, fotoVersao: true } }, servico: { select: { id: true, nome: true } }, adicionais: { where: { origem: "SITE", status: { not: "CANCELADO" } }, orderBy: { inicio: "asc" }, select: { premiosGanhos: premioReservadoFinanceiro, precoCentavos: true, servico: { select: { id: true, nome: true } } } }, antecipado: { select: { status: true, forma: true, link: true } } },
    orderBy: { inicio: "asc" },
  });
  return horarios.map(({ premiosGanhos, adicionais, antecipado, ...ag }) => {
    const premioBalcao = premiosGanhos.length > 0 || adicionais.some(a => a.premiosGanhos.length > 0);
    return { ...ag, adicionais: adicionais.map(a => ({ precoCentavos: a.precoCentavos, servico: a.servico })), premioBalcao,
      antecipado: premioBalcao && antecipado?.status === "PENDENTE" ? { ...antecipado, link: null } : antecipado };
  });
}

export async function historicoDoCliente(clienteId: string, limite = 20) {
  return db.agendamento.findMany({
    where: { clienteId, adicionalDeId: null, OR: [{ fim: { lte: new Date() } }, { status: { in: ["CONCLUIDO", "FALTOU", "CANCELADO"] } }] },
    include: { barbeiro: { select: { nome: true } }, servico: { select: { nome: true } }, adicionais: { select: { precoCentavos: true, servico: { select: { nome: true } } } } },
    orderBy: { inicio: "desc" },
    take: limite,
  });
}

/** O mesmo cliente nao pode estar em duas cadeiras ao mesmo tempo. */
async function checarChoqueDoCliente(clienteId: string, inicio: number, fim: number, ignorarId?: string) {
  const choque = await db.agendamento.findFirst({
    where: {
      clienteId,
      OR: [{ adicionalDeId: null }, { ocupaAgenda: true }],
      status: { in: [...ATIVOS_FUTUROS] },
      inicio: { lt: new Date(fim) },
      fim: { gt: new Date(inicio) },
      ...(ignorarId ? { id: { not: ignorarId } } : {}),
    },
  });
  if (choque) throw new ErroNegocio("Você já tem um horário marcado nesse mesmo período.", 422, "choque_cliente");
}

function checarJanela(inicio: number, cfg: { antecedenciaMinimaMin: number; janelaAgendamentoDias: number }) {
  const agora = Date.now();
  if (inicio < agora + cfg.antecedenciaMinimaMin * MIN) {
    throw new ErroNegocio(`Precisa ser com pelo menos ${cfg.antecedenciaMinimaMin} min de antecedência.`, 422, "antecedencia");
  }
  if (inicio > agora + cfg.janelaAgendamentoDias * 24 * 60 * MIN) {
    throw new ErroNegocio(`Da para agendar até ${cfg.janelaAgendamentoDias} dias à frente.`, 422, "janela");
  }
}

/** Quem faltou demais nos ultimos dias so marca falando com a equipe. */
export async function checarFaltas(clienteId: string, cfg: { limiteFaltas: number; janelaFaltasDias: number }) {
  if (cfg.limiteFaltas <= 0) return;
  const faltas = await db.agendamento.count({
    where: { clienteId, adicionalDeId: null, status: "FALTOU", inicio: { gt: new Date(Date.now() - cfg.janelaFaltasDias * 24 * 60 * MIN) } },
  });
  if (faltas >= cfg.limiteFaltas) {
    throw new ErroNegocio(
      `Como tivemos ${faltas} faltas nos últimos ${cfg.janelaFaltasDias} dias, esse horário precisa ser marcado com a equipe.`,
      422,
      "limite_faltas",
    );
  }
}

export async function agendarPeloCliente(p: {
  /** App autenticado usa identidade estável; bot sem sessão resolve pelo celular. */
  clienteId?: string;
  usuarioId?: string;
  sessaoVersao?: number;
  /** Injetado pela rota autenticada, sem relação com a origem do agendamento. */
  canalApp?: true;
  telefone: string;
  nome: string;
  barbeiroId: string;
  servicoId: string;
  servicosAdicionais?: string[];
  premioId?: string;
  precoEsperadoCentavos?: number;
  duracaoEsperadaMin?: number;
  inicio: Date;
  origem: Extract<OrigemAgendamento, "BOT" | "SITE">;
  semPreferencia?: boolean;
  forcarAvulso?: boolean;
}) {
  const cfg = await configuracao();
  if (p.usuarioId && !p.clienteId) throw new ErroNegocio("O cadastro da sessão precisa ser informado.", 401);
  const cliente = await db.cliente.findUnique({ where: p.clienteId ? { id: p.clienteId } : { telefone: p.telefone } });
  if ((p.clienteId && !cliente) || cliente?.excluidoEm) throw naoEncontrado("Cliente ativo");
  if (cliente) {
    const futuros = await db.agendamento.count({
      where: { clienteId: cliente.id, adicionalDeId: null, status: { in: [...ATIVOS_FUTUROS] }, fim: { gt: new Date() } },
    });
    if (futuros >= cfg.maxAgendamentosCliente) {
      throw new ErroNegocio(
        `Você já tem ${futuros} horário(s) marcado(s). Para marcar outro, cancele ou aguarde o próximo atendimento.`,
        422,
        "limite_cliente",
      );
    }
    await checarFaltas(cliente.id, cfg);
    const servicos = await Promise.all([p.servicoId, ...(p.servicosAdicionais ?? [])].map((id) => servicoDoBarbeiro(p.barbeiroId, id)));
    if (servicos.every(s => s && (s.duracaoPlanoMin == null || s.duracaoPlanoMin === s.duracaoMin))) {
      await checarChoqueDoCliente(cliente.id, +p.inicio, +p.inicio + servicos.reduce((s, x) => s + x!.duracaoMin, 0) * MIN);
    }
  }
  // criarAgendamento com ator null aplica antecedencia e janela.
  return criarAgendamento(
    {
      barbeiroId: p.barbeiroId,
      servicoId: p.servicoId,
      servicosAdicionais: p.servicosAdicionais,
      premioId: p.premioId,
      precoEsperadoCentavos: p.precoEsperadoCentavos,
      duracaoEsperadaMin: p.duracaoEsperadaMin,
      canalApp: p.canalApp,
      inicio: p.inicio,
      cliente: cliente ? { id: cliente.id } : { telefone: p.telefone, nome: p.nome },
      ...(p.usuarioId ? { titular: { usuarioId: p.usuarioId, sessaoVersao: p.sessaoVersao ?? 0 } } : {}),
      origem: p.origem,
      semPreferencia: p.semPreferencia,
      forcarAvulso: p.forcarAvulso,
    },
    null,
  );
}

async function doCliente(clienteId: string, agendamentoId: string) {
  const ag = await db.agendamento.findUnique({ where: { id: agendamentoId } });
  if (!ag || ag.clienteId !== clienteId || ag.adicionalDeId) throw naoEncontrado("Agendamento");
  if (!(ATIVOS_FUTUROS as readonly string[]).includes(ag.status)) {
    throw new ErroNegocio("Esse agendamento não pode mais ser alterado.");
  }
  const cfg = await configuracao();
  if (ag.inicio.getTime() - Date.now() < cfg.prazoCancelamentoMin * MIN) {
    const horas = Math.round((cfg.prazoCancelamentoMin / 60) * 10) / 10;
    throw new ErroNegocio(
      `Alterações pelo bot/site só até ${horas}h antes do horário. Fale com a barbearia.`,
      422,
      "prazo_alteracao",
    );
  }
  return { ag, cfg };
}

export async function cancelarPeloCliente(clienteId: string, agendamentoId: string, titular?: TitularAgenda, canalApp?: true) {
  if (canalApp && !titular) throw new ErroNegocio("Entre novamente para alterar seu horário.", 401, "sessao_invalida");
  const { ag, cfg } = await doCliente(clienteId, agendamentoId);
  await db.$transaction(async (tx) => {
    await travarClienteAgenda(tx, clienteId, titular);
    await checarTransicaoNaReserva(tx, canalApp && titular ? { clienteId, titular } : undefined);
    await travarBarbeiro(tx, ag.barbeiroId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cliente:${clienteId}`}))`;
    const atual = await tx.agendamento.findUniqueOrThrow({ where: { id: ag.id } });
    if (atual.clienteId !== clienteId || atual.adicionalDeId || atual.status !== ag.status || +atual.inicio !== +ag.inicio || atual.barbeiroId !== ag.barbeiroId) throw conflitoHorario();
    if (await grupoTemComanda(tx, ag.id)) throw new ErroNegocio("Este atendimento já tem comanda. Fale com a barbearia para cancelar.", 409, "comanda_existente");
    await tx.agendamento.update({ where: { id: ag.id }, data: { status: "CANCELADO" } });
    await tx.agendamento.updateMany({ where: { adicionalDeId: ag.id }, data: { status: "CANCELADO" } });
    await auditar(tx, titular?.usuarioId ?? null, "cancelar_pelo_cliente", "agendamento", ag.id);
  });
  void aoCancelarHorario(ag.id);
  publicar({ tipo: "agenda", barbeiroIds: [ag.barbeiroId], datas: [dataLocal(ag.inicio, cfg.fuso)] });
  return ag;
}

/** Remarca mantendo o servico; pode trocar de barbeiro. */
export async function remarcarPeloCliente(clienteId: string, agendamentoId: string, novoInicio: Date, barbeiroId?: string, forcarAvulso = false, precoEsperadoCentavos?: number, titular?: TitularAgenda, duracaoEsperadaMin?: number, canalApp?: true) {
  if (canalApp && !titular) throw new ErroNegocio("Entre novamente para alterar seu horário.", 401, "sessao_invalida");
  const { ag, cfg } = await doCliente(clienteId, agendamentoId);
  const adicionais = await db.agendamento.findMany({ where: { adicionalDeId: ag.id, origem: "SITE", status: { not: "CANCELADO" } }, orderBy: { inicio: "asc" } });
  if (adicionais.length && precoEsperadoCentavos === undefined) throw new ErroNegocio("Consulte o valor antes de remarcar.", 422, "preco_obrigatorio");
  const destino = barbeiroId ?? ag.barbeiroId;
  const ids = [ag.servicoId, ...adicionais.map((a) => a.servicoId)];
  const servicos = await Promise.all(ids.map((id) => servicoDoBarbeiro(destino, id)));
  if (servicos.some((s) => !s)) throw new ErroNegocio("Esse barbeiro não faz todos os serviços.");
  const inicio = novoInicio.getTime();
  checarJanela(inicio, cfg);
  if (servicos.every(s => s && (s.duracaoPlanoMin == null || s.duracaoPlanoMin === s.duracaoMin))) {
    await checarChoqueDoCliente(clienteId, inicio, inicio + servicos.reduce((n, item) => n + item!.duracaoMin, 0) * MIN, ag.id);
  }

  try {
    const novo = await db.$transaction(async (tx) => {
      await travarClienteAgenda(tx, clienteId, titular);
      await checarTransicaoNaReserva(tx, canalApp && titular ? { clienteId, titular } : undefined);
      // Trava origem e destino sempre na mesma ordem (evita deadlock entre remarcacoes cruzadas).
      for (const id of [...new Set([ag.barbeiroId, destino])].sort()) await travarBarbeiro(tx, id);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cliente:${clienteId}`}))`;
      const atual = await tx.agendamento.findUniqueOrThrow({ where: { id: ag.id } });
      if (atual.clienteId !== clienteId || atual.adicionalDeId || atual.status !== ag.status || +atual.inicio !== +ag.inicio || +atual.fim !== +ag.fim || atual.barbeiroId !== ag.barbeiroId) throw conflitoHorario();
      await conferirSemReservaAdicional(tx, ag.id);
      await conferirAntecipadoParaRemarcar(tx, ag.id);
      const adicionaisAtuais = await tx.agendamento.findMany({ where: { adicionalDeId: ag.id, origem: "SITE", status: { not: "CANCELADO" } }, orderBy: { inicio: "asc" } });
      if (adicionaisAtuais.length !== adicionais.length || adicionaisAtuais.some((a, i) => a.id !== adicionais[i].id || a.status !== adicionais[i].status || +a.inicio !== +adicionais[i].inicio || a.barbeiroId !== adicionais[i].barbeiroId)) throw conflitoHorario();
      if (adicionais.length && await tx.itemComanda.findFirst({ where: { agendamentoId: { in: [ag.id, ...adicionais.map((a) => a.id)] } } })) throw new ErroNegocio("Este atendimento já tem comanda. Fale com a barbearia para alterar.", 409);
      // Revalida sob trava o mesmo prazo exigido ao reservar; não prolonga o prêmio ao remarcar.
      await tx.$queryRaw`SELECT id FROM premios_ganhos WHERE "agendamentoId" = ${ag.id} AND status = 'RESERVADO' ORDER BY id FOR UPDATE`;
      const premios = await tx.premioGanho.findMany({ where: { agendamentoId: ag.id, status: "RESERVADO" }, select: { expiraEm: true, tipo: true } });
      if (premios.some((p) => p.expiraEm && +p.expiraEm < inicio)) throw new ErroNegocio("O novo horário ultrapassa a validade do prêmio reservado. Escolha uma data dentro da validade.", 422, "premio_validade");
      const ignorar = [ag.id, ...adicionais.map((a) => a.id)];
      const servicosAtuais = await Promise.all(ids.map(id => servicoDoBarbeiro(destino, id, tx)));
      if (!servicosAtuais.every(s => s !== null)) throw conflitoHorario();
      const contexto = await carregarContextoPreco(clienteId, ignorar, tx);
      const natal = await carregarAgendaNatal(cfg, destino, dataLocal(inicio, cfg.fuso), cfg.fuso, ignorar, tx);
      const cotacao = cotarServicos(servicosAtuais, { contexto, barbeiroId: destino, inicio, fuso: cfg.fuso, forcarAvulso, natal });
      if (precoEsperadoCentavos === undefined && cotacao.itens.some(item => item.agendaEspecial)) {
        throw new ErroNegocio("Confira e confirme o valor total do horário especial antes de remarcar.", 422, "preco_obrigatorio", { precoCentavos: cotacao.precoCentavos });
      }
      if (precoEsperadoCentavos !== undefined && cotacao.precoCentavos !== precoEsperadoCentavos) throw new ErroNegocio("O valor mudou. Consulte o horário novamente.", 409, "preco_alterado");
      if (duracaoEsperadaMin !== undefined && cotacao.duracaoMin !== duracaoEsperadaMin) throw new ErroNegocio("A duração mudou. Consulte o horário e confirme novamente.", 409, "duracao_alterada");
      const fim = inicio + cotacao.duracaoMin * MIN;
      const choque = await tx.agendamento.findFirst({ where: { clienteId, OR: [{ adicionalDeId: null }, { ocupaAgenda: true }], id: { not: ag.id }, status: { in: ["MARCADO", "CONFIRMADO", "CHEGOU", "EM_ATENDIMENTO", "CONCLUIDO"] }, inicio: { lt: new Date(fim) }, fim: { gt: new Date(inicio) } } });
      if (choque) throw new ErroNegocio("Você já tem um horário marcado nesse período.", 409, "choque_cliente");
      await validarEncaixe(tx, destino, { inicio, fim }, {
        fuso: cfg.fuso,
        intervaloEntreClientes: cfg.intervaloEntreClientes,
        ignorarAgendamentoId: ag.id,
      });
      const barbeiro = await tx.barbeiro.findUniqueOrThrow({ where: { id: destino } });
      const cadeiraId = destino === ag.barbeiroId ? ag.cadeiraId : barbeiro.cadeiraId;
      await validarCadeira(tx, cadeiraId, { inicio, fim }, ag.id, cfg.intervaloEntreClientes);
      const [principal, ...extras] = cotacao.itens;
      const n = await tx.agendamento.update({
        where: { id: ag.id },
        data: { cadeiraId, inicio: new Date(inicio), fim: new Date(fim), barbeiroId: destino, precoCentavos: principal.precoCentavos, assinaturaId: principal.assinaturaId, agendaEspecial: principal.agendaEspecial ?? false },
      });
      for (let i = 0; i < adicionais.length; i++) {
        const item = extras[i];
        await tx.agendamento.update({ where: { id: adicionais[i].id }, data: { barbeiroId: destino, inicio: new Date(item.inicio), fim: new Date(item.fim), precoCentavos: item.precoCentavos, assinaturaId: item.assinaturaId, agendaEspecial: item.agendaEspecial ?? false } });
      }
      await auditar(tx, titular?.usuarioId ?? null, "remarcar_pelo_cliente", "agendamento", ag.id, {
        de: ag.inicio.toISOString(),
        para: n.inicio.toISOString(),
        barbeiroId: destino,
      });
      return { ...n, premioBalcao: premios.some(p => premioFinanceiro(p.tipo)) };
    });
    publicar({
      tipo: "agenda",
      barbeiroIds: [...new Set([ag.barbeiroId, destino])],
      datas: [...new Set([dataLocal(ag.inicio, cfg.fuso), dataLocal(novo.inicio, cfg.fuso)])],
    });
    return novo;
  } catch (e) {
    if (e instanceof Error && e.message.includes("agendamentos_sem_sobreposicao")) throw conflitoHorario();
    throw e;
  }
}

/** Cliente confirma presenca (resposta ao lembrete). */
export async function confirmarPeloCliente(clienteId: string, agendamentoId: string, inicioEsperado?: Date) {
  const ag = await db.agendamento.findUnique({ where: { id: agendamentoId } });
  if (!ag || ag.clienteId !== clienteId || ag.adicionalDeId) throw naoEncontrado("Agendamento");
  if (inicioEsperado && +ag.inicio !== +inicioEsperado) throw conflitoHorario();
  if (ag.status === "CONFIRMADO") return ag;
  if (ag.status !== "MARCADO" || ag.inicio.getTime() < Date.now()) throw new ErroNegocio("Esse horário não pode mais ser confirmado.");
  const cfg = await configuracao();
  const novo = await db.$transaction(async (tx) => {
    await travarClienteAgenda(tx, clienteId);
    await travarBarbeiro(tx, ag.barbeiroId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cliente:${clienteId}`}))`;
    const atual = await tx.agendamento.findUnique({ where: { id: agendamentoId } });
    if (!atual || atual.clienteId !== clienteId || atual.adicionalDeId) throw naoEncontrado("Agendamento");
    if (atual.barbeiroId !== ag.barbeiroId || +atual.inicio !== +ag.inicio) throw conflitoHorario();
    if (atual.status === "CONFIRMADO") return atual;
    if (atual.status !== "MARCADO" || atual.inicio.getTime() < Date.now()) throw new ErroNegocio("Esse horário não pode mais ser confirmado.");
    const n = await tx.agendamento.update({ where: { id: agendamentoId }, data: { status: "CONFIRMADO" } });
    await tx.agendamento.updateMany({ where: { adicionalDeId: agendamentoId, ocupaAgenda: false, status: "MARCADO" }, data: { status: "CONFIRMADO" } });
    await auditar(tx, null, "confirmar_cliente", "agendamento", agendamentoId, {});
    return n;
  });
  publicar({ tipo: "agenda", barbeiroIds: [novo.barbeiroId], datas: [dataLocal(novo.inicio, cfg.fuso)] });
  return novo;
}

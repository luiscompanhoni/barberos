/**
 * Preco de um agendamento para quem tem assinatura: coberto (R$ 0), com
 * desconto de assinante (servico fora do plano) ou bloqueado pela regra do plano.
 */
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ErroNegocio } from "@/lib/erros";
import { diaSemana, dataLocal } from "@/lib/agenda/tempo";
import { carregarAgendaNatal, tarifaDeNatal, type AgendaNatal } from "@/lib/agenda/natal-2026";
import { avaliarUso, precoComDesconto, type Avaliacao, type PlanoRegras } from "./regras";
import type { UsoDoPlano } from "./regras";
import { situacaoDoCliente } from "./servico";
import { fimDoCicloManual } from "./registro-manual-regras";
import { ofertaDezembroEmHomologacao } from "@/lib/oferta-dezembro/config";
import { avaliarLimiteDezembro, dentroDoPeriodoGratis, FIM_GRATIS_DEZEMBRO, INICIO_GRATIS_DEZEMBRO } from "@/lib/oferta-dezembro/regras";

type Cliente = typeof db | Prisma.TransactionClient;

export type Precificacao = { assinaturaId: string | null; precoCentavos: number; nota: string | null; agendaEspecial?: true };

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (ms: number, fuso: string) => dataLocal(ms, fuso).split("-").reverse().join("/");

type PedidoPreco = {
  servicoId: string;
  barbeiroId: string;
  inicio: number;
  precoBase: number;
  fuso: string;
  forcarAvulso?: boolean;
  usosExtras?: UsoDoPlano[];
  natal?: AgendaNatal | null;
};

/** Uma leitura dos usos do plano serve para cotar todos os horários consultados. */
export async function carregarContextoPreco(clienteId: string, ignorar: string[] = [], c: Cliente = db) {
  const sit = await situacaoDoCliente(clienteId, c);
  if (!sit) return null;
  const a = sit.assinatura;
  const oferta = a.ofertaDezembro;
  if (oferta ? !ofertaDezembroEmHomologacao() || a.status !== "ATIVA" : !sit.valida) return null;
  const regras: PlanoRegras = {
    nome: a.plano.nome,
    intervaloMinDias: a.plano.intervaloMinDias,
    maxAgendamentosAbertos: a.plano.maxAgendamentosAbertos,
    diasSemana: a.plano.diasSemana,
    descontoExtrasPct: oferta ? 0 : a.plano.descontoExtrasPct,
    servicos: a.plano.servicos.map((s) => ({ servicoId: s.servicoId, usosPorCiclo: s.usosPorCiclo })),
    barbeiroIds: a.plano.barbeiros.map((b) => b.barbeiroId),
  };
  const agora = Date.now();
  const usos = await c.agendamento.findMany({
    where: {
      assinaturaId: a.id,
      ...(oferta ? { inicio: { gte: new Date(INICIO_GRATIS_DEZEMBRO), lt: new Date(FIM_GRATIS_DEZEMBRO) } } : {}),
      status: { not: "CANCELADO" }, // falta conta como uso (evita marcar e nao vir)
      ...(ignorar.length ? { id: { notIn: ignorar } } : {}),
    },
    select: { id: true, inicio: true, servicoId: true, status: true },
  });

  return { a, oferta, regras, usos: usos.map((u) => ({
    id: u.id,
    inicio: u.inicio.getTime(),
    servicoId: u.servicoId,
    futuro: u.inicio.getTime() > agora && (u.status === "MARCADO" || u.status === "CONFIRMADO"),
  })) };
}

export type ContextoPreco = Awaited<ReturnType<typeof carregarContextoPreco>>;

export function precoNoHorario(contexto: ContextoPreco, p: PedidoPreco): Precificacao {
  const natal = tarifaDeNatal(p.natal, p);
  const destaque = natal ? { agendaEspecial: true as const } : {};
  const avulso = { assinaturaId: null, precoCentavos: natal?.avulso ?? p.precoBase, nota: null, ...destaque };
  if (!contexto || (natal && p.forcarAvulso)) return avulso;
  const { a, oferta, regras, usos } = contexto;
  if (oferta && (p.inicio < +oferta.aceitaEm || !dentroDoPeriodoGratis(p.inicio))) return avulso;
  if (a.encerraEm && p.inicio >= a.encerraEm.getTime()) return avulso;
  const fimManual = fimDoCicloManual(a);
  if (fimManual !== null && (!a.cicloInicio || p.inicio < +a.cicloInicio || dataLocal(p.inicio, p.fuso) > fimManual)) return avulso;
  const usosConsiderados = [...usos, ...(p.usosExtras ?? [])];
  const avaliacao = avaliarUso({
    plano: regras,
    servicoId: p.servicoId,
    barbeiroId: p.barbeiroId,
    inicio: p.inicio,
    diaSemana: diaSemana(dataLocal(p.inicio, p.fuso)),
    usos: usosConsiderados,
    cicloInicio: a.cicloInicio?.getTime() ?? null,
  });
  const r: Avaliacao = avaliacao.cobre && oferta && avaliarLimiteDezembro(usosConsiderados, oferta.limiteUsos).restantes === 0
    ? { cobre: false, codigo: "limite_oferta", motivo: `Os ${oferta.limiteUsos} usos de Dezembro Grátis já estão reservados ou foram utilizados.` }
    : avaliacao;

  if (r.cobre) {
    if (natal && !natal.aceitaPlano) {
      throw new ErroNegocio(
        `As cinco vagas pelo plano já foram preenchidas. Você pode marcar como avulso por ${reais(natal.avulso)}.`,
        422, "regra_plano", { precoAvulso: natal.avulso, agendaEspecial: true },
      );
    }
    return { assinaturaId: a.id, precoCentavos: natal?.adicionalPlano ?? 0,
      nota: natal ? "Adicional de horário especial pelo plano" : `Pelo ${a.plano.nome}`, ...destaque };
  }

  const comDesconto = natal?.avulso ?? precoComDesconto(p.precoBase, regras.descontoExtrasPct);
  const nota = !natal && regras.descontoExtrasPct ? `Assinante: ${regras.descontoExtrasPct}% de desconto` : null;
  if (r.codigo === "servico" || p.forcarAvulso) return { assinaturaId: null, precoCentavos: comDesconto, nota, ...destaque };

  throw new ErroNegocio(
    `${r.motivo}${r.aPartirDe ? ` Pelo plano, o próximo pode ser a partir de ${dataBr(r.aPartirDe, p.fuso)}.` : ""} ` +
      `Se quiser, dá para marcar como avulso por ${reais(comDesconto)}.`,
    422,
    "regra_plano",
    { aPartirDe: r.aPartirDe ?? null, precoAvulso: comDesconto, codigoRegra: r.codigo, ...destaque },
  );
}

export async function precificar(p: PedidoPreco & {
  clienteId: string; ignorarAgendamentoId?: string; ignorarAgendamentoIds?: string[]; c?: Cliente;
}): Promise<Precificacao> {
  const ignorar = [...(p.ignorarAgendamentoId ? [p.ignorarAgendamentoId] : []), ...(p.ignorarAgendamentoIds ?? [])];
  const c = p.c ?? db;
  const data = dataLocal(p.inicio, p.fuso);
  const cfg = p.natal === undefined && data.startsWith("2026-12-")
    ? await c.configuracao.findUnique({ where: { id: 1 }, select: { agendaNatalBarbeiroId: true, agendaNatalServicoId: true } }) : null;
  const natal = p.natal ?? await carregarAgendaNatal(cfg, p.barbeiroId, data, p.fuso, ignorar, c);
  return precoNoHorario(await carregarContextoPreco(p.clienteId, ignorar, c), { ...p, natal });
}

/**
 * Plano acabou de ativar: horarios futuros que o cliente ja tinha marcado como
 * avulso passam a sair pelo plano, se as regras deixarem (na ordem da agenda).
 */
export async function aplicarPlanoAosFuturos(clienteId: string, fuso: string) {
  return db.$transaction(async tx => {
    // Mesma trava das reservas e da troca: o uso disponível não pode ser consumido duas vezes.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cliente:${clienteId}`}))`;
    const futuros = await tx.agendamento.findMany({
      where: { clienteId, assinaturaId: null, inicio: { gt: new Date() }, status: { in: ["MARCADO", "CONFIRMADO"] } },
      orderBy: { inicio: "asc" },
      select: { id: true, servicoId: true, barbeiroId: true, inicio: true, precoCentavos: true },
    });
    const cfg = await tx.configuracao.findUnique({ where: { id: 1 }, select: { agendaNatalBarbeiroId: true, agendaNatalServicoId: true } });
    let convertidos = 0;
    for (const a of futuros) {
      const horario = { ...a, inicio: +a.inicio, fuso };
      const natal = await carregarAgendaNatal(cfg, a.barbeiroId, dataLocal(a.inicio, fuso), fuso, [], tx);
      if (tarifaDeNatal(natal, horario)) continue;
      try {
        const p = await precificar({
          clienteId, servicoId: a.servicoId, barbeiroId: a.barbeiroId, inicio: a.inicio.getTime(),
          precoBase: a.precoCentavos, fuso, ignorarAgendamentoId: a.id, c: tx,
        });
        if (p.assinaturaId) {
          await tx.agendamento.update({ where: { id: a.id }, data: { assinaturaId: p.assinaturaId, precoCentavos: 0 } });
          convertidos++;
        }
      } catch (e) {
        if (!(e instanceof ErroNegocio)) throw e; // regra do plano nao deixa: continua avulso
      }
    }
    return convertidos;
  });
}

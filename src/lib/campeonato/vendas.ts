import type { Prisma, StatusAssinatura, StatusCobranca } from "@prisma/client";
import { travarClienteAgenda } from "@/lib/agenda/cliente-identidade";
import { dataLocal, instanteLocal } from "@/lib/agenda/tempo";
import { assinaturaTesteUnico } from "@/lib/assinaturas/teste-venda";
import { auditar } from "@/lib/auditoria";
import { EQUIPE, type Sessao } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { ErroNegocio, naoEncontrado, proibido } from "@/lib/erros";
import { fonteProvaRecebimento, provaRecebimentoValida } from "@/lib/pagamentos/recebimento";

type Janela = { id: string; inicio: Date; fim: Date };
type CobrancaVenda = {
  gatewayId: string; vencimento: Date; criadaEm: Date; status: StatusCobranca; pagaEm: Date | null;
  valorCentavos: number; valorRecebidoConfirmadoCentavos: number | null; recebidoConfirmadoEm: Date | null;
  recebimentoPendente: string | null; provaRecebimento: (Record<string, unknown> | Prisma.JsonObject) | null;
};
export type DadosVendaPlano = {
  registradaEm: Date;
  clienteComPlanoAnterior: boolean;
  assinatura: {
    criadaEm: Date; ativadaEm: Date | null; status: StatusAssinatura; canceladaEm: Date | null; encerraEm: Date | null;
    migracao: { id: string } | null; excluida: boolean; cobrancas: CobrancaVenda[];
  };
};
type ConfirmacaoVenda = { estado: "INAPTA" | "AGUARDANDO" } | { estado: "CONFIRMADA"; valorCentavos: number };

function noPeriodo(data: Date, campanha: Janela) {
  return data >= campanha.inicio && data < campanha.fim;
}

function pagamentoConhecido(cobranca: Pick<CobrancaVenda, "status" | "pagaEm" | "recebidoConfirmadoEm">) {
  return cobranca.status === "PAGA" || cobranca.status === "ESTORNADA" || cobranca.pagaEm !== null || cobranca.recebidoConfirmadoEm !== null;
}

export function conferirVendaPlanoCampeonato(venda: DadosVendaPlano, campanha: Janela, agora?: Date): ConfirmacaoVenda {
  const { registradaEm, assinatura } = venda;
  if (assinatura.excluida || assinatura.migracao || assinatura.status === "CANCELADA" || assinatura.canceladaEm ||
    assinatura.encerraEm || venda.clienteComPlanoAnterior || !noPeriodo(assinatura.criadaEm, campanha) ||
    !noPeriodo(registradaEm, campanha) || registradaEm < assinatura.criadaEm ||
    assinatura.cobrancas.some(c => c.status === "ESTORNADA")) return { estado: "INAPTA" };

  // O primeiro pagamento conhecido pode estar em conferência. Uma renovação paga não o substitui.
  const primeira = assinatura.cobrancas.filter(pagamentoConhecido).sort((a, b) =>
    +a.vencimento - +b.vencimento || +a.criadaEm - +b.criadaEm || a.gatewayId.localeCompare(b.gatewayId))[0];
  if (assinatura.status !== "ATIVA" || !assinatura.ativadaEm || !primeira || primeira.status !== "PAGA" ||
    !primeira.recebidoConfirmadoEm || primeira.recebimentoPendente ||
    primeira.valorRecebidoConfirmadoCentavos === null || primeira.valorRecebidoConfirmadoCentavos <= 0 ||
    primeira.valorRecebidoConfirmadoCentavos !== primeira.valorCentavos ||
    !provaRecebimentoValida(primeira) || fonteProvaRecebimento(primeira.provaRecebimento) === "simulado") return { estado: "AGUARDANDO" };

  const em = primeira.recebidoConfirmadoEm;
  if (!noPeriodo(em, campanha) || (agora && em > agora)) return { estado: "INAPTA" };
  if (primeira.provaRecebimento?.precisaoData === "DIA" && +registradaEm >= instanteLocal(dataLocal(em), 0)) {
    return { estado: "AGUARDANDO" };
  }
  if (em <= registradaEm || (primeira.pagaEm && primeira.provaRecebimento?.precisaoData !== "DIA" && primeira.pagaEm <= registradaEm)) {
    return { estado: "INAPTA" };
  }
  return { estado: "CONFIRMADA", valorCentavos: primeira.valorRecebidoConfirmadoCentavos };
}

function outraAdesaoConhecida(
  clienteId: string,
  anteriorA: Date,
  assinaturaId: string,
): Prisma.AssinaturaWhereInput {
  return {
    clienteId, id: { not: assinaturaId }, criadaEm: { lte: anteriorA },
    OR: [
      { ativadaEm: { not: null } }, { ultimoPagamentoManualEm: { not: null } }, { migracao: { isNot: null } },
      { cobrancas: { some: { OR: [
        { status: { in: ["PAGA", "ESTORNADA"] } }, { pagaEm: { not: null } }, { recebidoConfirmadoEm: { not: null } },
        { vinculosExternos: { some: {} } },
      ] } } },
    ],
  };
}

const dadosCobranca = {
  gatewayId: true, vencimento: true, criadaEm: true, status: true, pagaEm: true, valorCentavos: true,
  valorRecebidoConfirmadoCentavos: true, recebidoConfirmadoEm: true, recebimentoPendente: true, provaRecebimento: true,
} as const;

export async function registrarVendaPlanoCampeonato(
  sessao: Sessao,
  campanha: Janela,
  participante: { id: string; usuarioId: string },
  assinaturaId: string,
) {
  if (!EQUIPE.includes(sessao.papel) || (sessao.papel !== "DONO" && sessao.usuarioId !== participante.usuarioId)) throw proibido();
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"campeonato:" + campanha.id}))`;
    const atual = await tx.campeonato.findUnique({ where: { id: campanha.id },
      select: { id: true, inicio: true, fim: true, publicadoEm: true, encerradoEm: true, donoUsuarioId: true },
    });
    if (!atual) throw naoEncontrado("Campeonato");
    if (!atual.publicadoEm || atual.encerradoEm) throw new ErroNegocio("Os registros exigem um campeonato publicado e em aberto.", 409);
    if (sessao.papel === "DONO" && atual.donoUsuarioId !== sessao.usuarioId) throw proibido();
    const inscrito = await tx.campeonatoParticipante.findFirst({
      where: { id: participante.id, campeonatoId: campanha.id, usuarioId: participante.usuarioId }, select: { id: true },
    });
    if (!inscrito) throw naoEncontrado("Participante");
    const referencia = await tx.assinatura.findUnique({ where: { id: assinaturaId }, select: { clienteId: true } });
    if (!referencia) throw naoEncontrado("Assinatura");
    await travarClienteAgenda(tx, referencia.clienteId);
    // A sincronização do pagamento usa a mesma trava para esta assinatura.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"pix-mensal-assinatura:" + assinaturaId}, 0))`;
    const [anterior, assinatura] = await Promise.all([
      tx.campeonatoVendaPlano.findFirst({
        where: { OR: [{ assinaturaId }, { campeonatoId: campanha.id, clienteId: referencia.clienteId }] },
        select: { id: true, campeonatoId: true, assinaturaId: true, participanteId: true, registradaEm: true },
      }),
      tx.assinatura.findUnique({
        where: { id: assinaturaId },
        select: {
          clienteId: true, planoId: true, precoCentavos: true, criadaEm: true, ativadaEm: true, status: true, ultimoPagamentoManualEm: true,
          encerraEm: true, canceladaEm: true, migracao: { select: { id: true } }, cobrancas: { select: dadosCobranca },
        },
      }),
    ]);
    if (!assinatura || assinatura.clienteId !== referencia.clienteId) throw naoEncontrado("Assinatura");
    if (anterior) {
      if (anterior.campeonatoId === campanha.id && anterior.participanteId === participante.id && anterior.assinaturaId === assinaturaId) {
        return { id: anterior.id, registradaEm: anterior.registradaEm };
      }
      throw new ErroNegocio("Já existe uma atribuição para esta venda. O responsável é preservado para auditoria.", 409);
    }

    if (assinatura.status !== "PENDENTE" || assinatura.ativadaEm || assinatura.canceladaEm || assinatura.encerraEm || assinatura.migracao ||
      assinatura.ultimoPagamentoManualEm || !noPeriodo(assinatura.criadaEm, atual) || assinatura.cobrancas.some(pagamentoConhecido) ||
      assinaturaTesteUnico(assinatura)) {
      throw new ErroNegocio("Registre uma assinatura nova e pendente, antes do primeiro pagamento.", 409);
    }
    const outroPlano = await tx.assinatura.findFirst({
      where: outraAdesaoConhecida(assinatura.clienteId, assinatura.criadaEm, assinaturaId), select: { id: true },
    });
    if (outroPlano) throw new ErroNegocio("O cliente já tem histórico de plano. Esta adesão fica fora da apuração piloto.", 409);

    const registradaEm = new Date();
    if (!noPeriodo(registradaEm, atual)) throw new ErroNegocio("O registro precisa ser feito durante o campeonato.", 409);
    const venda = await tx.campeonatoVendaPlano.create({
      data: { campeonatoId: campanha.id, participanteId: participante.id, clienteId: assinatura.clienteId, assinaturaId, registradaEm },
      select: { id: true, registradaEm: true },
    });
    await auditar(tx, sessao.usuarioId, "campeonato_registrar_venda_plano", "campeonato_venda_plano", venda.id, { campeonatoId: campanha.id, participanteId: participante.id });
    return venda;
  });
}

export async function apurarVendasPlanoCampeonato(campanha: Janela, participantes: Array<{ id: string; nome: string }>, agora = new Date()) {
  const vendas = await db.campeonatoVendaPlano.findMany({
    where: { campeonatoId: campanha.id, participanteId: { in: participantes.map(p => p.id) }, registradaEm: { lte: agora } },
    select: {
      participanteId: true, clienteId: true, assinaturaId: true, registradaEm: true, cliente: { select: { excluidoEm: true } },
      assinatura: { select: {
        clienteId: true, status: true, criadaEm: true, ativadaEm: true, canceladaEm: true, encerraEm: true,
        migracao: { select: { id: true } }, cobrancas: { select: dadosCobranca },
      } },
    },
  });
  const where = vendas.map(v => outraAdesaoConhecida(v.clienteId, v.assinatura.criadaEm, v.assinaturaId));
  const antigos = where.length
    ? await db.assinatura.findMany({ where: { OR: where }, select: { clienteId: true }, distinct: ["clienteId"] })
    : [];
  const clientesComPlano = new Set(antigos.map(a => a.clienteId));
  const linhas = participantes.map(p => ({ ...p, registros: 0, confirmadas: 0, aguardando: 0, inaptas: 0, valorConfirmadoCentavos: 0 }));
  const linhasPorId = new Map(linhas.map(linha => [linha.id, linha]));

  for (const venda of vendas) {
    const linha = linhasPorId.get(venda.participanteId);
    if (!linha) continue;
    const resultado = conferirVendaPlanoCampeonato({
      registradaEm: venda.registradaEm,
      clienteComPlanoAnterior: clientesComPlano.has(venda.clienteId),
      assinatura: {
        ...venda.assinatura,
        excluida: venda.cliente.excluidoEm !== null || venda.assinatura.clienteId !== venda.clienteId,
        cobrancas: venda.assinatura.cobrancas.map(c => ({
          ...c, provaRecebimento: c.provaRecebimento && typeof c.provaRecebimento === "object" && !Array.isArray(c.provaRecebimento)
            ? c.provaRecebimento : null,
        })),
      },
    }, campanha, agora);
    linha.registros++;
    if (resultado.estado === "CONFIRMADA") {
      linha.confirmadas++;
      linha.valorConfirmadoCentavos += resultado.valorCentavos;
    } else if (resultado.estado === "INAPTA") linha.inaptas++;
    else linha.aguardando++;
  }
  return linhas.sort((a, b) => b.confirmadas - a.confirmadas || a.nome.localeCompare(b.nome, "pt-BR"));
}

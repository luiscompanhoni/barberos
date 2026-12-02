import type { Agendamento, Configuracao, Prisma } from "@prisma/client";
import { auditar } from "@/lib/auditoria";
import { BALCAO, exigirGestaoBarbeiro, type Sessao } from "@/lib/auth/sessao";
import { carregarContextoPreco, precoNoHorario } from "@/lib/assinaturas/agenda";
import type { UsoDoPlano } from "@/lib/assinaturas/regras";
import { valoresProtegidos } from "@/lib/comandas/total-reservado";
import { ErroNegocio, proibido } from "@/lib/erros";
import { STATUS_ATIVOS, servicoDoBarbeiro } from "./carregar";
import { validarHorarioCliente } from "./cliente-conflitos";
import { carregarAgendaNatal } from "./natal-2026";
import { dataLocal } from "./tempo";

type Tx = Prisma.TransactionClient;

const caixaRegistrado = {
  OR: [
    { status: "FECHADA" },
    { status: "ABERTA", pagamentos: { some: { OR: [{ status: "PAGO" }, { estornadoEm: { not: null } }] } } },
  ],
} satisfies Prisma.ComandaWhereInput;

/** Corrige o cliente do atendimento faturado, mantendo a titularidade das transações originais. */
export async function corrigirClienteNoCaixa(tx: Tx, ag: Agendamento, p: {
  cfg: Configuracao; ator: Sessao; clienteId: string; motivo?: string; outrosAjustes: boolean;
}) {
  const filhos = await tx.agendamento.findMany({
    where: { adicionalDeId: ag.id, OR: [{ status: { not: "CANCELADO" } }, { itemComanda: { isNot: null } }] },
    orderBy: [{ inicio: "asc" }, { id: "asc" }],
  });
  const grupo = [ag, ...filhos];
  const ids = grupo.map(item => item.id);
  const cRef = await tx.comanda.findFirst({ where: {
    ...caixaRegistrado, itens: { some: { agendamentoId: { in: ids } } },
  }, select: { id: true } });
  if (!cRef) return null;
  if (!BALCAO.includes(p.ator.papel)) throw proibido();
  if (p.outrosAjustes) throw new ErroNegocio("Salve a correção do cliente separada dos demais ajustes da reserva.", 422, "ajuste_caixa_separado");
  for (const item of filhos) exigirGestaoBarbeiro(p.ator, item.barbeiroId);

  await tx.$queryRaw`SELECT id FROM comandas WHERE id = ${cRef.id} FOR UPDATE`;
  const c = await tx.comanda.findFirst({ where: { id: cRef.id, ...caixaRegistrado }, include: {
    itens: { select: { agendamentoId: true } }, pagamentos: true, linksPagamento: true,
  } });
  if (!c || c.clienteId !== ag.clienteId || filhos.some(a => a.clienteId !== ag.clienteId)) {
    throw new ErroNegocio("Os cadastros da reserva e da comanda já estão diferentes. Confira o vínculo no caixa.", 409, "cliente_divergente");
  }
  if (c.itens.some(item => item.agendamentoId && !ids.includes(item.agendamentoId)) ||
      await tx.itemComanda.findFirst({ where: { agendamentoId: { in: ids }, comandaId: { not: c.id } }, select: { id: true } })) {
    throw new ErroNegocio("A comanda também está ligada a outro atendimento. Confira quais serviços pertencem a cada cliente no caixa.", 409, "comanda_compartilhada");
  }

  const cobrancas = valoresProtegidos(c);
  if (cobrancas.posPendente || cobrancas.linkPendente) {
    throw new ErroNegocio("Aguarde o pagamento em andamento ser confirmado no caixa para corrigir o cliente.", 409, "pagamento_em_andamento");
  }
  const antecipadoSemBaixa = await tx.pagamentoAntecipado.findFirst({
    where: { agendamentoId: { in: ids }, OR: [
      { status: { notIn: ["PAGO", "ESTORNADO"] } },
      { emissaoChave: { not: null } },
      { pagamentoComanda: { isNot: { comandaId: c.id } } },
    ] }, select: { id: true },
  });
  if (antecipadoSemBaixa) throw new ErroNegocio("Confira a baixa do pagamento online nessa comanda antes de corrigir o cliente.", 409, "antecipado_sem_baixa");
  if (await tx.premioGanho.findFirst({ where: { agendamentoId: { in: ids }, status: "RESERVADO" }, select: { id: true } })) {
    throw new ErroNegocio("Revise o prêmio que ainda está reservado antes de corrigir o cliente.", 409, "premio_reservado");
  }

  for (const item of grupo.filter(a => (!a.adicionalDeId || a.ocupaAgenda) && (STATUS_ATIVOS as readonly string[]).includes(a.status))) {
    await validarHorarioCliente(tx, p.clienteId, { inicio: +item.inicio, fim: +item.fim }, ids);
  }
  const titularidadePlano = await conferirPlanosDoCaixa(tx, grupo, p.clienteId, p.cfg);

  // A carteira usa a linha do cliente como trava para consumir saldo em comanda ou mensalidade.
  await tx.$queryRaw`SELECT id FROM clientes WHERE id = ${ag.clienteId} FOR UPDATE`;
  const cashback = await tx.beneficio.updateMany({
    where: { comandaOrigemId: c.id, clienteId: ag.clienteId, motivo: "CASHBACK", status: "DISPONIVEL" },
    data: { clienteId: p.clienteId },
  });
  await tx.comanda.update({ where: { id: c.id }, data: { clienteId: p.clienteId } });
  for (const item of filhos) {
    await tx.agendamento.update({ where: { id: item.id }, data: {
      clienteId: p.clienteId, assinaturaId: titularidadePlano.get(item.id) ?? null,
    } });
  }
  const corrigido = await tx.agendamento.update({ where: { id: ag.id }, data: {
    clienteId: p.clienteId, assinaturaId: titularidadePlano.get(ag.id) ?? null,
  } });
  const alteracao = { de: { clienteId: ag.clienteId }, para: { clienteId: p.clienteId }, motivo: p.motivo ?? null };
  await auditar(tx, p.ator.usuarioId, "corrigir_cliente", "comanda", c.id, { ...alteracao, agendamentoIds: ids, cashbackTransferido: cashback.count > 0 });
  await auditar(tx, p.ator.usuarioId, "corrigir_cliente", "agendamento", ag.id, { ...alteracao, comandaId: c.id });
  return { ag: corrigido, comandaId: c.id, barbeiroIds: [...new Set(grupo.map(a => a.barbeiroId))] };
}

async function conferirPlanosDoCaixa(tx: Tx, grupo: Agendamento[], clienteId: string, cfg: Configuracao) {
  const vinculados = grupo.filter(item => item.assinaturaId && item.status !== "CANCELADO");
  const resultado = new Map<string, string>();
  if (!vinculados.length) return resultado;
  const ids = grupo.map(a => a.id);
  const contexto = await carregarContextoPreco(clienteId, ids, tx);
  const usosExtras: UsoDoPlano[] = [];
  const erro = () => new ErroNegocio("O serviço foi lançado pelo plano. O novo cliente precisa ter cobertura nas mesmas condições para manter os valores da comanda.", 409, "plano_do_caixa");
  for (const item of vinculados) {
    const sb = await servicoDoBarbeiro(item.barbeiroId, item.servicoId, tx);
    if (!sb || !contexto) throw erro();
    const inicio = +item.inicio;
    const natal = await carregarAgendaNatal(cfg, item.barbeiroId, dataLocal(inicio, cfg.fuso), cfg.fuso, ids, tx);
    try {
      const preco = precoNoHorario(contexto, {
        barbeiroId: item.barbeiroId, servicoId: item.servicoId, inicio, fuso: cfg.fuso,
        precoBase: sb.precoCentavos, natal, usosExtras,
      });
      if (!preco.assinaturaId || preco.precoCentavos !== item.precoCentavos) throw erro();
      resultado.set(item.id, preco.assinaturaId);
      usosExtras.push({ id: item.id, servicoId: item.servicoId, inicio, futuro: inicio > Date.now() });
    } catch (e) {
      if (e instanceof ErroNegocio && e.codigo === "regra_plano") throw erro();
      throw e;
    }
  }
  return resultado;
}

import assert from "node:assert/strict";
import type { Sessao } from "@/lib/auth/sessao";
import { corrigirFormaPagamento } from "@/lib/comandas/correcao-pagamento";
import { db } from "@/lib/db";
import { ErroNegocio } from "@/lib/erros";

export async function testarCorrecaoComanda(dono: Sessao) {
  const gerente = { ...dono, papel: "GERENTE" as const };
  const recepcao = { ...dono, papel: "RECEPCAO" as const };
  const pagoEm = new Date("2032-01-03T13:00:00Z");
  const caixa = await db.caixa.create({ data: {
    status: "FECHADO", abertoEm: new Date(+pagoEm - 60_000), fechadoEm: new Date(+pagoEm + 60_000),
    fundoCentavos: 10000, contadoCentavos: 10000, esperadoCentavos: 10000, diferencaCentavos: 0,
    resumo: { totais: { PIX: 0, CREDITO: 0, DEBITO: 1200, DINHEIRO: 0, ONLINE: 0 }, faturado: 1200 },
  } });
  const comanda = await db.comanda.create({ data: {
    nomeAvulso: "Correção de teste", status: "FECHADA", fechadaEm: pagoEm,
    itens: { create: { descricao: "Venda", precoUnitCentavos: 1200 } },
    pagamentos: { create: { forma: "DEBITO", valorCentavos: 1200, status: "PAGO", pagoEm } },
  }, include: { pagamentos: true } });
  const [p] = comanda.pagamentos;
  const correcao = { pagamentoId: p.id, formaAnterior: "DEBITO", forma: "CREDITO", motivo: "Conferência do caixa" } as const;
  try {
    await assert.rejects(corrigirFormaPagamento(recepcao, comanda.id, correcao),
      (e) => e instanceof ErroNegocio && e.status === 403);
    await corrigirFormaPagamento(gerente, comanda.id, correcao);
    await corrigirFormaPagamento(gerente, comanda.id, correcao);
    await assert.rejects(corrigirFormaPagamento(gerente, comanda.id, { ...correcao, forma: "PIX" }),
      (e) => e instanceof ErroNegocio && e.codigo === "pagamento_alterado");
    const atual = await db.comanda.findUniqueOrThrow({ where: { id: comanda.id }, include: { pagamentos: true } });
    assert.equal(atual.status, "FECHADA");
    assert.deepEqual(atual.fechadaEm, pagoEm);
    assert.deepEqual(atual.pagamentos, [{ ...p, forma: "CREDITO" }]);
    const c = await db.caixa.findUniqueOrThrow({ where: { id: caixa.id } });
    assert.deepEqual(c.resumo, { totais: { PIX: 0, CREDITO: 1200, DEBITO: 0, DINHEIRO: 0, ONLINE: 0 }, faturado: 1200 });
    assert.equal(c.contadoCentavos, 10000);
    assert.equal(c.esperadoCentavos, 10000);
    assert.equal(await db.auditoria.count({ where: { entidadeId: comanda.id, acao: "corrigir_forma_pagamento" } }), 1);
    await corrigirFormaPagamento(gerente, comanda.id, { ...correcao, formaAnterior: "CREDITO", forma: "DINHEIRO" });
    const comDinheiro = await db.caixa.findUniqueOrThrow({ where: { id: caixa.id } });
    assert.equal(comDinheiro.contadoCentavos, 10000);
    assert.equal(comDinheiro.esperadoCentavos, 11200);
    assert.equal(comDinheiro.diferencaCentavos, -1200);
    await db.pagamentoComanda.update({ where: { id: p.id }, data: { gatewayPedidoId: "or_pos_correcao_teste" } });
    await assert.rejects(corrigirFormaPagamento(gerente, comanda.id, { ...correcao, formaAnterior: "DINHEIRO", forma: "PIX" }),
      (e) => e instanceof ErroNegocio && e.codigo === "pagamento_nao_editavel");
    console.log("OK  gerente corrige a forma manual em comanda fechada, com auditoria e resumo do caixa");
  } finally {
    await db.comanda.delete({ where: { id: comanda.id } });
    await db.caixa.delete({ where: { id: caixa.id } });
  }
}

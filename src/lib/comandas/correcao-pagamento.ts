import type { Caixa, FormaRecebimento, Prisma } from "@prisma/client";
import { auditar } from "@/lib/auditoria";
import { exigirPermissao } from "@/lib/auth/permissoes";
import type { Sessao } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { ErroNegocio, naoEncontrado } from "@/lib/erros";
import { STATUS_ATIVOS } from "@/lib/estornos/regras";
import { publicar } from "@/lib/eventos";
import { pagamentoManualCorrigivel, resumoComanda } from "./regras";

type Correcao = { pagamentoId: string; formaAnterior: FormaRecebimento; forma: FormaRecebimento; motivo: string };

async function corrigirCaixas(
  tx: Prisma.TransactionClient, usuarioId: string, comandaId: string, pagoEm: Date,
  de: FormaRecebimento, para: FormaRecebimento, valor: number, motivo: string,
) {
  // Serializa a correção com o fechamento e mantém a contagem da gaveta registrada pela equipe.
  const caixas = await tx.$queryRaw<Caixa[]>`
    SELECT * FROM caixas WHERE "abertoEm" <= ${pagoEm}
      AND (status = 'ABERTO' OR "fechadoEm" >= ${pagoEm}) ORDER BY id FOR UPDATE
  `;
  for (const caixa of caixas) {
    if (caixa.status !== "FECHADO") continue;
    const antigo = caixa.resumo;
    const totais = antigo && typeof antigo === "object" && !Array.isArray(antigo) ? antigo.totais : null;
    const erro = () => new ErroNegocio("O fechamento original precisa de conferência antes da correção.", 409, "caixa_divergente");
    if (!antigo || typeof antigo !== "object" || Array.isArray(antigo) || !totais || typeof totais !== "object" || Array.isArray(totais)) throw erro();
    const anterior = totais[de], atual = totais[para] ?? 0;
    if (typeof anterior !== "number" || anterior < valor || typeof atual !== "number"
      || caixa.esperadoCentavos === null || caixa.contadoCentavos === null) throw erro();
    const deltaDinheiro = (para === "DINHEIRO" ? valor : 0) - (de === "DINHEIRO" ? valor : 0);
    const esperadoCentavos = caixa.esperadoCentavos + deltaDinheiro;
    const diferencaCentavos = caixa.contadoCentavos - esperadoCentavos;
    const resumo = { ...antigo, totais: { ...totais, [de]: anterior - valor, [para]: atual + valor } };
    await tx.caixa.update({ where: { id: caixa.id }, data: { resumo, esperadoCentavos, diferencaCentavos } });
    await auditar(tx, usuarioId, "corrigir_caixa", "caixa", caixa.id, {
      comandaId, motivo,
      antes: { totais, esperadoCentavos: caixa.esperadoCentavos, diferencaCentavos: caixa.diferencaCentavos },
      depois: { totais: resumo.totais, esperadoCentavos, diferencaCentavos },
    });
  }
}

/** Corrige só a classificação de um recebimento manual, na data original. */
export async function corrigirFormaPagamento(s: Sessao, comandaId: string, correcao: Correcao) {
  await exigirPermissao(s, "corrigir_pagamento");
  const { pagamentoId, formaAnterior, forma, motivo } = correcao;
  const mudou = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM comandas WHERE id = ${comandaId} FOR UPDATE`;
    const c = await tx.comanda.findUnique({ where: { id: comandaId }, include: { itens: true, pagamentos: true } });
    if (!c) throw naoEncontrado("Comanda");
    const pg = c.pagamentos.find(p => p.id === pagamentoId);
    if (!pg) throw naoEncontrado("Pagamento");
    if (c.status === "CANCELADA" || !pagamentoManualCorrigivel(pg)) {
      throw new ErroNegocio("Somente pagamentos manuais sem estorno podem ser corrigidos em uma comanda ativa ou fechada.", 409, "pagamento_nao_editavel");
    }
    if (pg.forma === forma) return false;
    if (pg.forma !== formaAnterior) throw new ErroNegocio("A forma de pagamento mudou. Atualize a comanda e confira novamente.", 409, "pagamento_alterado");
    if (await tx.pedidoEstorno.findFirst({ where: { tipo: "COMANDA", referenciaId: pg.id, status: { in: STATUS_ATIVOS } }, select: { id: true } })) {
      throw new ErroNegocio("Resolva o pedido de estorno deste pagamento antes de corrigir a forma.", 409, "estorno_aberto");
    }
    if (pg.forma === "DINHEIRO" || forma === "DINHEIRO") {
      const trocoAnterior = resumoComanda(c.itens, c.pagamentos, c.descontoCentavos).troco;
      const pagamentos = c.pagamentos.map(p => p.id === pg.id ? { ...p, forma } : p);
      if (resumoComanda(c.itens, pagamentos, c.descontoCentavos).troco !== trocoAnterior) {
        throw new ErroNegocio("Esta correção mudaria o troco da comanda. Confira o recebimento em dinheiro e o troco dado.", 409, "pagamento_com_troco");
      }
    }
    if (pg.pagoEm) await corrigirCaixas(tx, s.usuarioId, c.id, pg.pagoEm, pg.forma, forma, pg.valorCentavos, motivo);
    await tx.pagamentoComanda.update({ where: { id: pg.id }, data: { forma } });
    await auditar(tx, s.usuarioId, "corrigir_forma_pagamento", "comanda", c.id, {
      comanda: c.numero, pagamentoId: pg.id, valorCentavos: pg.valorCentavos, motivo,
      antes: { forma: pg.forma }, depois: { forma },
    });
    return true;
  });
  if (mudou) publicar({ tipo: "comanda", comandaId });
}

import { describe, expect, it } from "vitest";
import { conferirVendaPlanoCampeonato, type DadosVendaPlano } from "../src/lib/campeonato/vendas";

const campanha = { id: "campanha", inicio: new Date("2026-12-01T03:00:00Z"), fim: new Date("2026-12-29T03:00:00Z") };
const registradaEm = new Date("2026-12-08T13:00:00Z");

function dadosVenda(): DadosVendaPlano {
  const pagaEm = new Date("2026-12-08T13:45:02Z");
  return {
    registradaEm,
    clienteComPlanoAnterior: false,
    assinatura: {
      ativadaEm: new Date("2026-12-08T13:49:02Z"), status: "ATIVA", canceladaEm: null, encerraEm: null,
      migracao: null, criadaEm: new Date("2026-12-08T12:58:00Z"), excluida: false,
      cobrancas: [{
        gatewayId: "charge_test", vencimento: new Date("2026-12-08T00:00:00Z"), criadaEm: new Date("2026-12-08T12:59:00Z"),
        status: "PAGA", pagaEm, valorCentavos: 9900, valorRecebidoConfirmadoCentavos: 9900, recebidoConfirmadoEm: pagaEm,
        recebimentoPendente: null, provaRecebimento: {
          versao: 1, fonte: "pagarme", referencia: "charge_test", status: "paid",
          campoValor: "charge.paid_amount", campoData: "charge.paid_at", valorCentavos: 9900, em: pagaEm.toISOString(),
        },
      }],
    },
  };
}

describe("apuração piloto de vendas de planos", () => {
  it("conta apenas a primeira mensalidade paga e comprovada após a atribuição no período", () => {
    expect(conferirVendaPlanoCampeonato(dadosVenda(), campanha)).toEqual({ estado: "CONFIRMADA", valorCentavos: 9900 });

    const anterior = dadosVenda();
    anterior.registradaEm = new Date("2026-12-08T13:47:00Z");
    expect(conferirVendaPlanoCampeonato(anterior, campanha)).toEqual({ estado: "INAPTA" });
  });

  it("aguarda confirmação de cobrança sem prova financeira", () => {
    const venda = dadosVenda();
    venda.assinatura.cobrancas[0].provaRecebimento = null;
    expect(conferirVendaPlanoCampeonato(venda, campanha)).toEqual({ estado: "AGUARDANDO" });
  });

  it("não considera renovação, migração, cancelamento ou estorno de primeira mensalidade", () => {
    const base = dadosVenda();
    const casos: DadosVendaPlano[] = [
      { ...base, clienteComPlanoAnterior: true },
      { ...base, assinatura: { ...base.assinatura, migracao: { id: "migracao" } } },
      { ...base, assinatura: { ...base.assinatura, status: "CANCELADA" } },
      { ...base, assinatura: { ...base.assinatura, encerraEm: new Date("2026-12-29T03:00:00Z") } },
      { ...base, assinatura: { ...base.assinatura, cobrancas: [
        { ...base.assinatura.cobrancas[0], status: "ESTORNADA" },
        { ...base.assinatura.cobrancas[0], vencimento: new Date("2026-12-14T00:00:00Z") },
      ] } },
    ];
    for (const caso of casos) expect(conferirVendaPlanoCampeonato(caso, campanha)).toEqual({ estado: "INAPTA" });
  });

  it("não prova a ordem da atribuição com um recebimento conhecido apenas pelo dia", () => {
    const venda = dadosVenda();
    const cobranca = venda.assinatura.cobrancas[0];
    cobranca.provaRecebimento = { ...cobranca.provaRecebimento!, precisaoData: "DIA" };
    expect(conferirVendaPlanoCampeonato(venda, campanha)).toEqual({ estado: "AGUARDANDO" });
  });
});

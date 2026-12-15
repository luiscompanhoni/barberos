import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditarAssinaturas, classificarContrato, type ContratoRemoto, type AssinaturaLocal } from "../scripts/lib/auditoria-celcoin-viva";

const agora = Date.parse("2026-12-14T15:00:00Z");
const titular = { id: "cliente-teste", cpf: "52998224725", nome: "Pessoa Fictícia", telefone: "5511999990100" };
const parcela = { galaxPayId: 10, subscriptionGalaxPayId: 7, value: 11800, payday: "2026-12-07", paydayDateDateTime: "2026-12-07 12:00:00", status: "payedPix" };
const contrato: ContratoRemoto = {
  galaxPayId: 7, mainPaymentMethodId: "pix", status: "active", periodicity: "monthly", value: 11800,
  Customer: { document: titular.cpf, name: titular.nome, phones: [titular.telefone] }, Transactions: [parcela],
};
const local: AssinaturaLocal = { id: "assinatura-teste", clienteId: titular.id, gatewayId: "cashbarber:teste", status: "ATIVA", precoCentavos: 11800, pausadaEm: null, encerraEm: null, ultimoPagamentoManualEm: null };
const classificar = (c: ContratoRemoto) => classificarContrato(c, 11800, "2026-12-14", 3, agora);
const auditar = (ls = [local], ts = [titular], cs = [contrato]) => auditarAssinaturas(ls, ts, cs, "2026-12-14", 3, agora);
beforeEach(() => { vi.useFakeTimers().setSystemTime(agora); });
afterEach(() => { vi.useRealTimers(); });

describe("prévia de conciliação Celcoin, sem alterar pagamentos ou acessos", () => {
  it("confirma o ciclo atual e ignora uma cobrança de mês futuro", () => {
    const futura = { ...parcela, galaxPayId: 11, payday: "2027-01-07", status: "pendingPix" };
    expect(classificar({ ...contrato, Transactions: [parcela, futura] })).toMatchObject({ estado: "EM_DIA", vencimento: "2026-12-07", transacao: "celtx_10" });
  });
  it("separa atraso após a tolerância de uma parcela ainda tolerada", () => {
    const atrasada = { ...parcela, status: "pendingPix" };
    expect(classificar({ ...contrato, Transactions: [atrasada] }).estado).toBe("INADIMPLENTE");
    expect(classificar({ ...contrato, Transactions: [{ ...atrasada, payday: "2026-12-12" }] }).estado).toBe("TOLERANCIA");
  });
  it.each(["payExternal", "free", "authorized", "chargeback", "cancelByContract", "desconhecido"])("não infere pagamento ou atraso de %s", status => {
    expect(classificar({ ...contrato, Transactions: [{ ...parcela, status }] }).estado).toBe("REVISAR");
  });
  it("não usa uma parcela antiga, parcial, duplicada ou sem data de recebimento", () => {
    expect(classificar({ ...contrato, Transactions: [{ ...parcela, payday: "2026-10-07" }] }).estado).toBe("REVISAR");
    expect(classificar({ ...contrato, Transactions: [{ ...parcela, value: 5000 }] }).estado).toBe("REVISAR");
    expect(classificar({ ...contrato, Transactions: [parcela, { ...parcela, galaxPayId: 11 }] }).estado).toBe("REVISAR");
    expect(classificar({ ...contrato, Transactions: [{ ...parcela, paydayDateDateTime: undefined }] }).estado).toBe("REVISAR");
  });
  it("propõe vínculo legado só para titular e contrato únicos", () => {
    expect(auditar()[0]).toMatchObject({ tipo: "CASHBARBER_LEGADA", contratoId: "celsub_7", estado: "EM_DIA" });
    expect(auditar([local], [titular, { ...titular, id: "outro" }])[0].estado).toBe("REVISAR");
    expect(auditar([local], [titular], [contrato, { ...contrato, galaxPayId: 8 }])[0].estado).toBe("REVISAR");
    expect(auditar([local], [{ ...titular, telefone: "5511988880100" }])[0].estado).toBe("REVISAR");
    expect(auditar([local], [titular], [])[0].estado).toBe("REVISAR");
  });
  it("preserva pagamentos manuais, outros gateways, pausas e contratos cancelados", () => {
    expect(auditar([{ ...local, gatewayId: "sub_teste" }])[0].estado).toBe("FORA_ESCOPO");
    expect(auditar([{ ...local, pausadaEm: new Date(agora) }])[0].estado).toBe("REVISAR");
    expect(auditar([{ ...local, status: "CANCELADA" }])).toEqual([]);
    expect(auditar([local], [titular], [{ ...contrato, status: "canceled" }])[0].estado).toBe("REVISAR");
  });
});

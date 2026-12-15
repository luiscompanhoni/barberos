import { somarMes } from "@/lib/assinaturas/regras";
import { somarDias } from "@/lib/agenda/tempo";
import { converterCobrancasDaAssinatura } from "@/lib/pagamentos/celcash";
import { cpfValido, nomeChave, telefoneValido } from "../dados/cadastros-verificados";

export type ContratoRemoto = Parameters<typeof converterCobrancasDaAssinatura>[0] & {
  status?: string;
  periodicity?: string;
  value?: number;
  Customer?: { document?: string | null; name?: string | null; phones?: (string | number)[] | null } | null;
};

type TitularLocal = { id: string; cpf: string | null; nome: string; telefone: string };
export type AssinaturaLocal = {
  id: string; clienteId: string; gatewayId: string | null; status: string; precoCentavos: number;
  pausadaEm: Date | null; encerraEm: Date | null; ultimoPagamentoManualEm: Date | null;
};

export function cpfDoContrato(c: ContratoRemoto) { return cpfValido(c.Customer?.document ?? null); }

function titularConfere(local: TitularLocal | undefined, remoto: ContratoRemoto, titulares: TitularLocal[]) {
  const cpf = cpfDoContrato(remoto);
  if (!cpf || !local || cpfValido(local.cpf) !== cpf || titulares.filter(t => cpfValido(t.cpf) === cpf).length !== 1) return false;
  const nome = nomeChave(local.nome);
  if (!nome.includes(" ") || nome !== nomeChave(remoto.Customer?.name ?? "")) return false;
  const telefones = (remoto.Customer?.phones ?? []).map(t => telefoneValido(String(t))).filter(Boolean);
  return !telefones.length || telefones.includes(telefoneValido(local.telefone));
}

/** Proposta, nunca autorização de escrita. Uma posição ausente ou ambígua não é inadimplência. */
export function classificarContrato(c: ContratoRemoto, valor: number, hoje: string, tolerancia: number, agora: number) {
  const revisao = (motivo: string) => ({ estado: "REVISAR" as const, motivo, vencimento: null, transacao: null });
  if (c.status !== "active" || c.periodicity !== "monthly" || c.value !== valor || !Number.isSafeInteger(valor) || valor <= 0) return revisao("contrato, periodicidade ou valor divergente");
  let parcelas: ReturnType<typeof converterCobrancasDaAssinatura>;
  try { parcelas = converterCobrancasDaAssinatura(c, `celsub_${c.galaxPayId}`); }
  catch { return revisao("parcelas não conferíveis"); }
  const vencimento = parcelas.filter(p => p.vencimento <= hoje).map(p => p.vencimento).sort().at(-1);
  if (!vencimento || somarMes(vencimento) <= hoje) return revisao("sem ciclo atual comprovado");
  const ciclo = parcelas.filter(p => p.vencimento === vencimento);
  const anteriores = parcelas.filter(p => p.vencimento < vencimento && ["ATRASADA", "ESTORNADA", "PENDENTE"].includes(p.status));
  if (ciclo.length !== 1 || ciclo[0].valorCentavos !== valor || anteriores.length) return revisao("parcela duplicada, valor divergente ou ciclo anterior pendente");
  const p = ciclo[0];
  const dados = { vencimento, transacao: p.id };
  if (p.status === "PAGA" && p.recebimento?.valorCentavos === valor && Date.parse(p.recebimento.em) <= agora) {
    return { estado: "EM_DIA" as const, motivo: "pagamento integral comprovado no ciclo", ...dados };
  }
  // Não classificar autorização em trânsito, isenção, cancelamento, estorno ou pagamento externo como atraso.
  const bruta = c.Transactions?.find(t => `celtx_${t.galaxPayId}` === p.id);
  if (p.status === "ATRASADA" && bruta && ["pendingPix", "pendingBoleto", "denied", "notCompensated", "unavailablePix", "notSend"].includes(bruta.status)) {
    return hoje > somarDias(vencimento, tolerancia)
      ? { estado: "INADIMPLENTE" as const, motivo: "parcela vencida sem pagamento após tolerância", ...dados }
      : { estado: "TOLERANCIA" as const, motivo: "parcela dentro da tolerância", ...dados };
  }
  return revisao("pagamento pendente ou sem comprovação inequívoca");
}

export function auditarAssinaturas(assinaturas: AssinaturaLocal[], titulares: TitularLocal[], contratos: ContratoRemoto[], hoje: string, tolerancia: number, agora: number) {
  const usados = new Set(assinaturas.filter(a => a.gatewayId?.startsWith("celsub_")).map(a => a.gatewayId!));
  return assinaturas.filter(a => a.status !== "CANCELADA").map(a => {
    const base = { assinaturaId: a.id, clienteId: a.clienteId, statusLocal: a.status };
    const tipo = a.gatewayId?.startsWith("celsub_") ? "CELCASH_NATIVA" : a.gatewayId?.startsWith("cashbarber:") ? "CASHBARBER_LEGADA" : "OUTRA_ORIGEM";
    const revisar = (motivo: string) => ({ ...base, tipo, estado: "REVISAR", motivo, contratoId: null, vencimento: null, transacao: null });
    if (tipo === "OUTRA_ORIGEM") return { ...revisar("preservar provedor ou pagamento manual"), estado: "FORA_ESCOPO" };
    if (a.pausadaEm || a.encerraEm || a.ultimoPagamentoManualEm || assinaturas.filter(x => x.clienteId === a.clienteId && x.status !== "CANCELADA").length !== 1) return revisar("pausa, encerramento, pagamento manual ou assinatura múltipla");
    const local = titulares.find(t => t.id === a.clienteId);
    const cpf = cpfValido(local?.cpf ?? null);
    const candidatos = tipo === "CELCASH_NATIVA"
      ? contratos.filter(c => `celsub_${c.galaxPayId}` === a.gatewayId)
      : contratos.filter(c => cpf && cpfDoContrato(c) === cpf && c.status === "active");
    if (candidatos.length !== 1 || !titularConfere(local, candidatos[0], titulares)) return revisar("titular ou contrato sem vínculo único comprovável");
    const c = candidatos[0], contratoId = `celsub_${c.galaxPayId}`;
    if (tipo === "CASHBARBER_LEGADA" && usados.has(contratoId)) return revisar("contrato já vinculado a outra assinatura");
    return { ...base, tipo, contratoId, ...classificarContrato(c, a.precoCentavos, hoje, tolerancia, agora) };
  });
}

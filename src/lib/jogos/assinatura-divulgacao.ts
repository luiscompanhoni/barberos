import type { Jogo, JogoPremio, Prisma } from "@prisma/client";
import { elegiveis, TOTAL_BPS } from "./regras";
import { sortearResultado } from "./resultado-sorteio";
import type { FatiaRoleta } from "./tipos";

export const PREMIO_ASSINATURA_DIVULGACAO = "roleta-black-frio-rascunho-limpeza";
export const PLANO_ASSINATURA_DIVULGACAO = "cmuvul2h7001xumxgkkymy589";
export const ROTULO_ASSINATURA_DIVULGACAO = "1 mês de assinatura grátis";

export function incluirAssinaturaDivulgacao(comuns: JogoPremio[], assinatura: JogoPremio | null) {
  if (!assinatura || !comuns.length) return comuns;
  const totalComuns = comuns.reduce((total, p) => total + p.chanceBps, 0);
  const [primeiro, ...resto] = comuns.map(p => ({ ...p, chanceBps: p.chanceBps * (TOTAL_BPS - 1) }));
  // A linha histórica fica desligada nas campanhas. O vale do link público tem disponibilidade própria.
  return [primeiro, { ...assinatura, ativo: true, estoque: null, rotulo: ROTULO_ASSINATURA_DIVULGACAO,
    chanceBps: totalComuns, raridade: "LENDARIO" as const, icone: "coroa" }, ...resto];
}

export async function premiosDaDivulgacao(tx: Prisma.TransactionClient, jogoId: string, comuns: JogoPremio[]) {
  const [premio, plano] = await Promise.all([
    tx.jogoPremio.findFirst({ where: { id: PREMIO_ASSINATURA_DIVULGACAO, jogoId, tipo: "BRINDE",
      ativo: false, limiteMensal: null } }),
    tx.plano.findFirst({ where: { id: PLANO_ASSINATURA_DIVULGACAO, ativo: true }, select: { id: true } }),
  ]);
  return incluirAssinaturaDivulgacao(comuns, plano ? premio : null);
}

export function fatiasComPesos(fatias: FatiaRoleta[], premios: JogoPremio[]) {
  const pesos = new Map(premios.map(p => [p.id, p.chanceBps]));
  return fatias.map(f => ({ ...f, peso: pesos.get(f.id), rarissimo: f.id === PREMIO_ASSINATURA_DIVULGACAO }));
}

export async function confirmarSorteioDivulgacao(tx: Prisma.TransactionClient, jogo: Jogo, comuns: JogoPremio[],
  noMes: Map<string, number>, mult: number, premioId?: string) {
  const premios = await premiosDaDivulgacao(tx, jogo.id, elegiveis(comuns, noMes));
  const sorteio = sortearResultado(jogo, premios, noMes, null, mult, premioId);
  if (sorteio?.resultado.tipo === "ROLETA") sorteio.resultado.fatias = fatiasComPesos(sorteio.resultado.fatias, premios);
  return sorteio;
}

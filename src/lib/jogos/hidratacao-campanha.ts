import { nomeComparavel } from "@/lib/clientes/segmentos";
import { TOTAL_BPS } from "./regras";
import type { JogoPremio } from "@prisma/client";

export const JOGO_HIDRATACAO = "hidratacao-garantida-black";
export const SERVICO_HIDRATACAO_BLACK = "cmuvukumf0007umxgu453eiln";
export const PREMIO_HIDRATACAO = "hidratacao-garantida-black-hidratacao";
export const CAMPANHAS_HIDRATACAO = {
  frio: "campanha-hidratacao-frio",
  muitoFrio: "campanha-hidratacao-muito-frio",
} as const;

export const chaveHidratacao = (clienteId: string) => `hidratacao:${clienteId}`;

export function campanhaDeHidratacao(id: string) {
  return id === CAMPANHAS_HIDRATACAO.frio || id === CAMPANHAS_HIDRATACAO.muitoFrio;
}

type PremioDaOferta = Pick<JogoPremio, "ativo" | "tipo" | "servicoId" | "valorCentavos" | "chanceBps" | "estoque" | "limiteMensal">;

export function premioDaHidratacao(premios: PremioDaOferta[]) {
  const [p] = premios;
  return premios.length === 1 && p.ativo && p.tipo === "SERVICO" && p.servicoId === SERVICO_HIDRATACAO_BLACK && p.valorCentavos === 0 &&
    p.chanceBps === TOTAL_BPS && p.estoque === null && p.limiteMensal === null ? p : null;
}

export function incluiCorte(nome: string) {
  const normalizado = nomeComparavel(nome);
  return normalizado === "corte de cabelo" || normalizado === "corte barba";
}

import { randomInt } from "node:crypto";
import type { Jogo, JogoPremio } from "@prisma/client";
import { reais } from "@/lib/cliente-api";
import { comBonus, elegiveis, montarGrade, sortear, type Simbolo } from "./regras";
import type { FatiaRoleta, ResultadoJogada } from "./tipos";

const semPremioEstreia: FatiaRoleta = { id: "estreia-sem-premio", rotulo: "Não foi dessa vez", cor: "#52525b", icone: "nada", tipo: "NADA", raridade: "COMUM" };
function fatia(p: JogoPremio, mult: number): FatiaRoleta {
  const { id, rotulo, cor, icone, tipo, raridade } = p;
  const dados = { id, rotulo, cor, icone, tipo, raridade };
  if (tipo !== "CREDITO") return dados;
  const valorCentavos = comBonus(p.valorCentavos, mult);
  return { ...dados, valorCentavos, rotulo: reais(valorCentavos) };
}

export function fatiasDoJogo(premios: JogoPremio[], estreia: boolean, mult: number) {
  const fatias = premios.map(p => estreia && p.tipo === "NADA" ? { ...fatia(p, mult), rotulo: semPremioEstreia.rotulo } : fatia(p, mult));
  if (estreia && !fatias.some(f => f.tipo === "NADA")) fatias.push(semPremioEstreia);
  return fatias;
}

function montarResultado(jogo: Jogo, fatias: FatiaRoleta[], primeiro: FatiaRoleta, quantidade: number): ResultadoJogada {
  if (jogo.tipo === "ROLETA") {
    const indice = fatias.findIndex(f => f.id === primeiro.id);
    if (indice < 0) throw new Error("Prêmio sorteado fora da roda.");
    return { tipo: "ROLETA", fatias, indice };
  }
  if (jogo.tipo === "RASPADINHA") {
    const simbolo = (p: FatiaRoleta): Simbolo => ({ simbolo: p.id, rotulo: p.rotulo, icone: p.icone });
    const reais = fatias.filter(p => p.tipo !== "NADA");
    return { tipo: "RASPADINHA", ...montarGrade(primeiro.tipo === "NADA" ? null : simbolo(primeiro), reais.map(simbolo), randomInt) };
  }
  return { tipo: "CAIXA", quantidade };
}

export function sortearResultado(jogo: Jogo, premios: JogoPremio[], noMes: Map<string, number>, estreia: "ganha" | "perde" | null, mult: number, premioConfirmado?: string) {
  const fatias = fatiasDoJogo(elegiveis(premios, noMes), estreia !== null, mult);
  const estoque = new Map(premios.map(p => [p.id, p.estoque]));
  const quantidade = estreia || jogo.tipo !== "CAIXA" ? 1 : Math.max(1, jogo.premiosPorJogada);
  const sorteados: JogoPremio[] = [];
  if (estreia === "perde") {
    const nada = fatias.find(f => f.tipo === "NADA")!;
    return { estoque, sorteados, resultado: montarResultado(jogo, fatias, nada, quantidade) };
  }
  const candidatos = premioConfirmado ? premios.filter(p => p.id === premioConfirmado) :
    estreia === "ganha" ? premios.filter(p => p.tipo !== "NADA") : premios;
  for (let i = 0; i < quantidade; i++) {
    const pool = elegiveis(candidatos.map(p => ({ ...p, estoque: estoque.get(p.id) ?? null })), noMes);
    if (!pool.length) {
      if (sorteados.length) break;
      return null;
    }
    const p = pool.length === 1 ? pool[0] : sortear(pool, randomInt(pool.reduce((t, item) => t + item.chanceBps, 0)));
    sorteados.push(p);
    noMes.set(p.id, (noMes.get(p.id) ?? 0) + 1);
    if (p.estoque !== null) estoque.set(p.id, p.estoque - 1);
  }
  return { estoque, sorteados, resultado: montarResultado(jogo, fatias, fatia(sorteados[0], mult), quantidade) };
}

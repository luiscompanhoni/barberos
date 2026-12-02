import { randomInt, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { sessaoAtual } from "@/lib/auth/sessao";
import { ErroNegocio } from "@/lib/erros";
import { situacaoDoCliente } from "@/lib/assinaturas/servico";
import { chaveFichaIndividualDivulgacao, divulgacaoIndisponivel, roletaDosFrios } from "./divulgacao-config";
import { LINKS_ROLETA, type OrigemDivulgacao } from "./divulgacao-regras";
import { jogarPelaDivulgacao, paraCliente, premiosExibiveis } from "./motor";
import { multiplicador, sortear } from "./regras";
import { fatiasComPesos, premiosDaDivulgacao } from "./assinatura-divulgacao";
import { fatiasDoJogo } from "./resultado-sorteio";
import { giroNecessario, type GiroDivulgacao } from "./divulgacao-giro";
import type { FatiaRoleta, JogadaCliente } from "./tipos";

const comPremios = { premios: { include: { agendamento: true } } } as const;
const TOTAL_GIROS_DIVULGACAO = 2;

export async function clienteVerificadoDaDivulgacao() {
  const sessao = await sessaoAtual();
  if (sessao?.papel !== "CLIENTE" || !sessao.clienteId) return null;
  const usuario = await db.usuario.findUnique({
    where: { id: sessao.usuarioId }, select: { telefoneVerificadoEm: true },
  });
  return usuario?.telefoneVerificadoEm ? sessao.clienteId : null;
}

export async function donoDoGiroIndividual() {
  const sessao = await sessaoAtual();
  if (sessao?.papel !== "DONO") return null;
  const dono = await db.usuario.findUnique({ where: { id: sessao.usuarioId }, select: { telefone: true, telefoneVerificadoEm: true } });
  if (!dono?.telefoneVerificadoEm) return null;
  const cliente = await db.cliente.findFirst({ where: { telefone: dono.telefone, excluidoEm: null,
    OR: [{ usuarioId: null }, { usuarioId: sessao.usuarioId }] }, select: { id: true } });
  return cliente?.id ?? null;
}

export async function vitrineDivulgacao(clienteId: string | null, giro: GiroDivulgacao | null = null, donoId: string | null = null) {
  const [jogo, entrada, assinatura] = await Promise.all([
    roletaDosFrios(db),
    clienteId ? db.divulgacaoRoleta.findUnique({
      where: { clienteId }, include: { jogada: { include: comPremios }, jogadaBonus: { include: comPremios } },
    }) : null,
    clienteId ? situacaoDoCliente(clienteId) : null,
  ]);
  const jogada = entrada?.jogada ? paraCliente(entrada.jogada) : null;
  const bonus = entrada?.jogadaBonus ? paraCliente(entrada.jogadaBonus) : null;
  if (!jogo && !jogada) return null;
  const individual = jogo && donoId ? await db.fichaJogo.findUnique({
    where: chaveFichaIndividualDivulgacao(donoId, jogo.id), include: { jogada: { include: comPremios } },
  }) : null;
  const premios = jogo ? await premiosDaDivulgacao(db, jogo.id, await premiosExibiveis(jogo.premios)) : [];
  const fatias = fatiasComPesos(fatiasDoJogo(premios, false, 100), premios);
  const previa = !individual && !jogada && giro && giro.jogoId === jogo?.id ? previaDoGiro(giro, fatias) : null;
  const extra = individual ? (individual.jogada ? paraCliente(individual.jogada) : null) : bonus;
  const fichas = individual ? Number(!individual.jogadaId && (!individual.expiraEm || individual.expiraEm > new Date()))
    : jogo ? TOTAL_GIROS_DIVULGACAO - Number(Boolean(jogada ?? previa)) - Number(Boolean(bonus)) : 0;
  return {
    id: jogo?.id ?? jogada!.jogoId, nome: "Roleta Black",
    fatias, fichas, somenteIndividual: Boolean(individual),
    pendente: jogada, previa, bonus: extra, proximaGratisEm: null,
    comoGanhar: ["Resgate o prêmio junto de um corte ou outro atendimento na Black."],
    multiplicador: multiplicador(Boolean(assinatura?.valida), jogo?.bonusAssinantePct ?? 0),
    identificou: Boolean(entrada),
  };
}

export async function registrarVisitaDivulgacao(origem: OrigemDivulgacao, visitante: string) {
  await db.visitaDivulgacaoRoleta.createMany({ data: [{ origem, visitante }], skipDuplicates: true });
}

function previaDoGiro(giro: GiroDivulgacao, fatias: FatiaRoleta[]): JogadaCliente | null {
  const indice = fatias.findIndex(f => f.id === giro.premioId);
  if (indice === -1) return null;
  return {
    id: giro.id, jogoId: giro.jogoId, tipo: "ROLETA", vitoria: true, multiplicador: 100,
    resultado: { tipo: "ROLETA", fatias, indice }, premios: [], revelada: false, criadoEm: giro.criadoEm,
  };
}

export async function giroJaRetirado(clienteId: string | null) {
  if (!clienteId) return null;
  const entrada = await db.divulgacaoRoleta.findUnique({ where: { clienteId }, include: { jogada: { include: comPremios } } });
  return entrada?.jogada ? paraCliente(entrada.jogada) : null;
}

export async function girarDivulgacao(origem: OrigemDivulgacao, anterior: GiroDivulgacao | null) {
  const jogo = await roletaDosFrios(db);
  if (!jogo) throw divulgacaoIndisponivel();
  const premios = await premiosDaDivulgacao(db, jogo.id, await premiosExibiveis(jogo.premios));
  if (!premios.length) throw divulgacaoIndisponivel();
  const giro = anterior ?? {
    id: randomUUID(), origem, jogoId: jogo.id, criadoEm: new Date().toISOString(),
    premioId: sortear(premios, randomInt(premios.reduce((total, p) => total + p.chanceBps, 0))).id,
  };
  const previa = giro.jogoId === jogo.id ? previaDoGiro(giro, fatiasComPesos(fatiasDoJogo(premios, false, 100), premios)) : null;
  if (!previa) throw new ErroNegocio("O prêmio desse giro ficou indisponível.", 409, "premio_indisponivel");
  return { giro, previa };
}

export async function retirarDivulgacao(clienteId: string, giro: GiroDivulgacao | null, permiteAjuda: boolean) {
  const anterior = await giroJaRetirado(clienteId);
  if (anterior) return anterior;
  if (!giro) throw giroNecessario();
  return jogarPelaDivulgacao(clienteId, { ...giro, permiteAjuda });
}

export const rotaDivulgacao = (origem: OrigemDivulgacao) => `/c/roleta/${LINKS_ROLETA[origem].caminho}`;

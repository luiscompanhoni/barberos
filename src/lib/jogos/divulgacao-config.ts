import type { Prisma } from "@prisma/client";
import { idModeloSegmento } from "@/lib/campanhas/modelos-segmento";
import { ErroNegocio } from "@/lib/erros";
import type { ResgateDivulgacao } from "./divulgacao-giro";
import { roletaPermiteDivulgacao } from "./divulgacao-regras";
import { fichaDoEnvio } from "./fichas-campanha";

export type JogarDivulgacao = ResgateDivulgacao | { bonus: "publico" | "individual"; jogoId: string };
export const FICHA_INDIVIDUAL_DIVULGACAO = { origem: "MANUAL", referencia: "divulgacao:individual" } as const;

export const chaveFichaIndividualDivulgacao = (clienteId: string, jogoId: string) => ({
  jogoId_clienteId_origem_referencia: { clienteId, jogoId, ...FICHA_INDIVIDUAL_DIVULGACAO },
});

export const divulgacaoAtiva = () => process.env.ROLETA_DIVULGACAO_ATIVA === "true";

export async function roletaDosFrios(tx: Prisma.TransactionClient) {
  return divulgacaoAtiva() ? roletaConfiguradaDosFrios(tx) : null;
}

export async function roletaConfiguradaDosFrios(tx: Prisma.TransactionClient) {
  const campanha = await tx.campanha.findUnique({
    where: { id: idModeloSegmento("frio") },
    select: { jogo: { include: { premios: { where: { ativo: true }, orderBy: [{ ordem: "asc" }, { criadoEm: "asc" }] } } } },
  });
  const jogo = campanha?.jogo;
  const agora = new Date();
  // A divulgação tem liberação própria. O catálogo e as campanhas mantêm os seus estados.
  return jogo?.tipo === "ROLETA" && !jogo.soAssinante &&
    (!jogo.inicioEm || jogo.inicioEm <= agora) && (!jogo.fimEm || jogo.fimEm > agora) &&
    roletaPermiteDivulgacao(jogo.premios) ? jogo : null;
}

export const divulgacaoIndisponivel = () =>
  new ErroNegocio("A roleta desta campanha está indisponível no momento.", 409, "roleta_indisponivel");


async function prepararResgateDivulgacao(tx: Prisma.TransactionClient, clienteId: string, chave: string, giro: ResgateDivulgacao) {
  const entrada = await tx.divulgacaoRoleta.findUnique({ where: { clienteId } });
  if (entrada?.jogadaId) return entrada.jogadaId;
  if ((await roletaDosFrios(tx))?.id !== giro.jogoId) throw divulgacaoIndisponivel();
  if (await tx.jogada.findUnique({ where: { chave }, select: { id: true } })) {
    throw new ErroNegocio("Esse giro já foi retirado.", 409, "giro_usado");
  }
  if (!entrada) await tx.divulgacaoRoleta.create({
    data: { clienteId, origem: giro.origem, permiteAjuda: giro.permiteAjuda },
  });
  return null;
}

async function prepararGiroExtraDivulgacao(tx: Prisma.TransactionClient, clienteId: string, jogoId: string) {
  const entrada = await tx.divulgacaoRoleta.findUnique({ where: { clienteId }, select: { jogadaId: true, jogadaBonusId: true } });
  if (!entrada?.jogadaId) throw new ErroNegocio("Confirme seu primeiro prêmio para liberar o giro extra.", 409, "primeiro_giro");
  if ((await roletaDosFrios(tx))?.id !== jogoId) throw divulgacaoIndisponivel();
  return entrada.jogadaBonusId;
}

export async function prepararJogadaDivulgacao(tx: Prisma.TransactionClient, clienteId: string, chave: string, giro: JogarDivulgacao, expiraEm: Date) {
  const extra = "bonus" in giro;
  if (extra && giro.bonus === "individual") {
    if ((await roletaDosFrios(tx))?.id !== giro.jogoId) throw divulgacaoIndisponivel();
    const ficha = await tx.fichaJogo.findUnique({ where: chaveFichaIndividualDivulgacao(clienteId, giro.jogoId) });
    if (!ficha || (ficha.expiraEm && ficha.expiraEm <= new Date())) {
      throw new ErroNegocio("Não há um giro individual disponível nesta conta.", 409, "sem_jogadas");
    }
    return ficha.jogadaId ? { anterior: ficha.jogadaId } : { fichaId: ficha.id };
  }
  const anterior = extra ? await prepararGiroExtraDivulgacao(tx, clienteId, giro.jogoId)
    : await prepararResgateDivulgacao(tx, clienteId, chave, giro);
  if (anterior) return { anterior };
  const referencia = extra ? `divulgacao-extra:${clienteId}` : `divulgacao:${clienteId}`;
  return { fichaId: await fichaDoEnvio(tx, giro.jogoId, clienteId, referencia, expiraEm) };
}

export function registrarJogadaDivulgacao(tx: Prisma.TransactionClient, clienteId: string, jogadaId: string, giro: JogarDivulgacao) {
  if ("bonus" in giro && giro.bonus === "individual") return;
  return tx.divulgacaoRoleta.update({ where: { clienteId }, data: "bonus" in giro ? { jogadaBonusId: jogadaId } : { jogadaId } });
}

import { randomInt } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { ErroNegocio } from "@/lib/erros";
import { encerrarFichasAnteriores } from "./fichas-cadastro";

export const JOGOS_ESTREIA = ["roleta", "caixa-black", "raspadinha"] as const;
export const participaDaEstreia = (id: string) => JOGOS_ESTREIA.some(jogo => jogo === id);
type Tx = Prisma.TransactionClient;

/** Chamado sob a trava do cliente, tanto na leitura da central quanto na primeira jogada. */
export async function carregarEstreia(tx: Tx, clienteId: string) {
  let inscricao = await tx.estreiaJogos.findUnique({ where: { clienteId } });
  if (!inscricao) {
    const cliente = await tx.cliente.findUnique({ where: { id: clienteId }, select: { usuario: { select: { papel: true, criadoEm: true } } } });
    if (cliente?.usuario?.papel !== "CLIENTE") return null;
    const anterior = await tx.jogada.findFirst({ where: { clienteId, origem: { not: "CAMPANHA" } }, select: { id: true } });
    if (anterior) return null;
    inscricao = await tx.estreiaJogos.create({ data: {
      clienteId, cadastroEm: cliente.usuario.criadoEm, jogoPremiadoId: JOGOS_ESTREIA[randomInt(JOGOS_ESTREIA.length)],
    } });
    await encerrarFichasAnteriores(tx, clienteId, inscricao.cadastroEm, inscricao.inicioEm);
  }
  const jogadas = inscricao.concluidaEm ? [] : await tx.jogada.findMany({
    where: { clienteId, origem: "ESTREIA" }, select: { jogoId: true },
  });
  return { ...inscricao, usados: new Set(jogadas.map(j => j.jogoId)) };
}

export type EstadoEstreia = NonNullable<Awaited<ReturnType<typeof carregarEstreia>>>;
export async function fichaDaEstreia(tx: Tx, estreia: EstadoEstreia, jogoId: string) {
  if (!participaDaEstreia(jogoId) || estreia.usados.has(jogoId)) {
    throw new ErroNegocio("Não há uma jogada de estreia disponível neste jogo.", 409, "sem_jogadas");
  }
  const chave = { clienteId: estreia.clienteId, jogoId, origem: "ESTREIA" as const, referencia: "cadastro" };
  return tx.fichaJogo.upsert({ where: { jogoId_clienteId_origem_referencia: chave }, create: chave, update: {} });
}

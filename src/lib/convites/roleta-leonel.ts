import type { Prisma } from "@prisma/client";
import { idModeloSegmento } from "@/lib/campanhas/modelos-segmento";
import type { SegmentoLeonel } from "./jornada-leonel";
import { ErroNegocio } from "@/lib/erros";
import { noAr } from "@/lib/jogos/motor";
import { CAMPANHA_TESTE_FRIO, idReenvioTesteFrio, permiteRoletaTeste } from "./link";

/** Reserva o link individual fora da fila de disparos. Só abre depois que o WhatsApp aceita a mensagem. */
export async function reservarRoletaLeonel(tx: Prisma.TransactionClient, segmento: SegmentoLeonel, clienteId: string, token: string) {
  const reenvioId = idReenvioTesteFrio(token);
  const campanhaId = reenvioId ? CAMPANHA_TESTE_FRIO : idModeloSegmento(segmento);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`campanha:${campanhaId}`}))`;
  const campanha = await tx.campanha.findUnique({
    where: { id: campanhaId }, include: { jogo: { include: { premios: { where: { ativo: true, chanceBps: { gt: 0 } } } } } },
  });
  const jogo = campanha?.jogo;
  if (!campanha || campanha.status === "ENCERRADA" || !jogo || jogo.tipo !== "ROLETA" ||
      (reenvioId ? !permiteRoletaTeste(token, campanha, 0) : !noAr(jogo)) || jogo.soAssinante) {
    throw new ErroNegocio("Configure uma roleta ativa para este segmento em Campanhas antes de enviar o convite.", 409);
  }
  if (jogo.premios.some(p => p.tipo === "NADA") || !jogo.premios.some(p => p.estoque === null && p.limiteMensal === null)) {
    throw new ErroNegocio("A roleta deste convite precisa ter prêmio em todas as jogadas e uma opção disponível para todos os convidados.", 409);
  }
  const anterior = await tx.campanhaEnvio.findUnique({ where: { campanhaId_clienteId: { campanhaId, clienteId } }, select: { id: true } });
  let destino = campanhaId;
  if (anterior) {
    if (!reenvioId) throw new ErroNegocio("Já existe um envio desta campanha para o cliente. Confira o histórico.", 409);
    // O novo teste retém a mesma roleta e preserva o link e o giro anteriores.
    const reenvio = await tx.campanha.create({ data: {
      id: reenvioId, nome: campanha.nome, segmentos: [], mensagem: campanha.mensagem, limiteDiario: 1, jogoId: jogo.id, status: "PAUSADA",
    } });
    destino = reenvio.id;
  }
  await tx.campanhaEnvio.create({ data: { campanhaId: destino, clienteId, token, lote: 0, status: "PULADO" } });
}

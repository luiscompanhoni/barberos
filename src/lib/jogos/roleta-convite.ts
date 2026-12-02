import type { Prisma } from "@prisma/client";
import { envioComLinkLiberado } from "@/lib/campanhas/link-acesso";
import { idModeloSegmento } from "@/lib/campanhas/modelos-segmento";
import { campanhaDeTesteFrio, permiteRoletaTeste } from "@/lib/convites/link";
import { naoEncontrado } from "@/lib/erros";
import { roletaConfiguradaDosFrios } from "./divulgacao-config";

export type RoletaDoConvite = { token: string; envioId: string; campanhaId: string; testeFrio: boolean };

export function campanhaDaRoletaDosFrios(campanhaId: string) {
  return campanhaId === idModeloSegmento("frio") || campanhaDeTesteFrio(campanhaId);
}

export async function mesmoJogoDaDivulgacao(tx: Prisma.TransactionClient, campanhaId: string, jogoId: string) {
  if (!campanhaDaRoletaDosFrios(campanhaId)) return false;
  return (await roletaConfiguradaDosFrios(tx))?.id === jogoId;
}

/** A campanha pode mudar enquanto o giro espera pela trava do cliente. */
export async function revalidarEnvioDaRoleta(tx: Prisma.TransactionClient, convite: RoletaDoConvite, clienteId: string, jogoId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`campanha:${convite.campanhaId}`}))`;
  const envio = await tx.campanhaEnvio.findUnique({
    where: { id: convite.envioId, campanhaId: convite.campanhaId, token: convite.token, clienteId, campanha: { jogoId }, ...envioComLinkLiberado },
    include: { campanha: { include: { jogo: true } } },
  });
  const jogo = envio?.campanha.jogo;
  if (!envio || !jogo || (convite.testeFrio && !permiteRoletaTeste(convite.token, envio.campanha, envio.lote))) throw naoEncontrado("Link");
  return { envio, validadeDias: jogo.validadeDias };
}

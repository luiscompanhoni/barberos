import type { Conversa } from "@prisma/client";
import { RECUSA_CONVITE } from "@/lib/bot/convite-app-textos";
import { db } from "@/lib/db";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { dentroJanela24h, provedorWhatsApp } from "@/lib/whatsapp/canal";
import { comPreferenciaDaConversa, enviarNaConversa } from "@/lib/whatsapp/conversas";
import type { RespostaWhatsAppDirect } from "@/lib/whatsapp/direct";
import { testeEquipeAtivo } from "@/lib/whatsapp/teste-equipe";
import { telefoneCanonico } from "@/lib/whatsapp/webhook";
import { canalConviteAtivo } from "./canal";
import { classificacaoDaPermissao, instanteDeAjudaQuente, perguntouPeloLink } from "./jornada-leonel";
import { destinoDaJornada, ehJornadaQuenteComAceite } from "./link";

export const ACAO_ABERTURA_QUENTE_META = "convite_quente_meta";

export async function associarSaidaQuente(token: string, mensagemId: string, etapa: "aberturaId" | "linkId", agendarAjuda = true) {
  await db.$transaction(async tx => {
    // O recibo pode chegar antes de a mensagem ser vinculada à jornada.
    const [m] = await tx.$queryRaw<{ criadoEm: Date; lidaEm: Date | null }[]>`
      SELECT "criadoEm", "lidaEm" FROM mensagens WHERE id = ${mensagemId} FOR UPDATE`;
    if (!m) return;
    const j = await tx.jornadaConviteApp.findUniqueOrThrow({ where: { token }, select: { retomadas: true } });
    await tx.jornadaConviteApp.updateMany({ where: { token, parouEm: null }, data: {
      [etapa]: mensagemId, proximaEm: agendarAjuda && j.retomadas < 2 ? instanteDeAjudaQuente(Math.max(+m.criadoEm, +(m.lidaEm ?? m.criadoEm))) : null,
    } });
  });
}

export async function conviteQuentePendente(conversa: Conversa) {
  if (conversa.conviteApp !== "AGUARDANDO" || conversa.recusaAutomaticas) return null;
  const j = await db.jornadaConviteApp.findUnique({ where: { conversaId: conversa.id }, include: {
    abertura: { select: { criadoEm: true, erro: true, wamid: true } },
  } });
  return j && ehJornadaQuenteComAceite(j.token) ? j : null;
}

export async function responderConviteQuente(conversa: Conversa, j: NonNullable<Awaited<ReturnType<typeof conviteQuentePendente>>>,
  texto: string, aindaComBot: () => Promise<boolean>, testeEquipe: boolean, opcoes: {
    entradaCloud?: boolean;
    respostaDirect?: RespostaWhatsAppDirect;
    enviar?: (texto: string, previaLink: boolean) => Promise<{ ok: boolean; wamid: string | null; mensagemId: string }>;
  } = {}) {
  const entrada = conversa.ultimaEntradaEm;
  // O horário da mensagem recebida pela Cloud tem precisão de segundos.
  const { respostaDirect } = opcoes;
  const ordem = (data: Date) => opcoes.entradaCloud ? Math.floor(+data / 1000) : +data;
  if (!j.abertura || j.abertura.erro || !entrada || ordem(entrada) < ordem(j.abertura.criadoEm) || j.parouEm || j.linkId ||
    +entrada - +j.inicioEm > 14 * 86_400_000 || j.clienteId !== conversa.clienteId || !await aindaComBot()) return false;

  // O envio avulso por modelo aprovado só pode continuar no mesmo número oficial.
  const aberturaOficial = !!j.aberturaId && j.abertura.wamid?.startsWith("wamid.") &&
    !!await db.auditoria.findFirst({ where: { acao: ACAO_ABERTURA_QUENTE_META, entidade: "mensagem", entidadeId: j.aberturaId }, select: { id: true } });
  if (aberturaOficial && (!respostaDirect || !conversa.whatsappDirect || respostaDirect.timestamp !== +entrada ||
    telefoneCanonico(respostaDirect.waId) !== conversa.telefone || !dentroJanela24h(entrada) || testeEquipeAtivo() ||
    quarentenaRestauracao() || process.env.WHATSAPP_ENVIOS_BLOQUEADOS === "true")) return false;

  const ultima = await db.mensagem.findFirst({ where: { conversaId: conversa.id, autor: { in: ["BOT", "EQUIPE", "SISTEMA"] }, erro: null },
    orderBy: [{ criadoEm: "desc" }, { id: "desc" }], select: { id: true, autor: true, texto: true, criadoEm: true } });
  const perguntaFoiAUltimaSaida = !!ultima && ordem(ultima.criadoEm) <= ordem(entrada) && ultima.autor === "BOT" &&
    (ultima.id === j.aberturaId || (+ultima.criadoEm >= +j.abertura.criadoEm && perguntouPeloLink(ultima.texto)));
  const respostaAberturaOficial = perguntaFoiAUltimaSaida && ultima?.id === j.aberturaId;
  const permissao = aberturaOficial
    ? classificacaoDaPermissao(texto, false) ??
      (respostaAberturaOficial && /^pode mandar[.!?]*$/i.test(texto.trim()) ? "aceitou" : null)
    : classificacaoDaPermissao(texto, perguntaFoiAUltimaSaida);
  if (!permissao) {
    await db.jornadaConviteApp.updateMany({ where: { token: j.token, linkId: null, parouEm: null }, data: { respostaEm: entrada, proximaEm: null } });
    return false;
  }
  if (conversa.waId && telefoneCanonico(conversa.waId) !== conversa.telefone) return false;
  if ((!aberturaOficial && !await canalConviteAtivo(testeEquipe)) || !await aindaComBot()) return false;

  const recusou = permissao === "recusou";
  const reservou = await db.$transaction(async tx => {
    const mudou = await tx.conversa.updateMany({ where: { id: conversa.id, estado: "BOT", clienteId: j.clienteId,
      recusaAutomaticas: false, conviteApp: "AGUARDANDO", ultimaEntradaEm: entrada,
      ...(aberturaOficial && { whatsappDirect: true }),
      cliente: { aceitaMensagens: true, excluidoEm: null, telefone: conversa.telefone } }, data: { conviteApp: "ENCERRADO" } });
    if (!mudou.count) return false;
    await tx.jornadaConviteApp.update({ where: { token: j.token }, data: {
      respostaEm: entrada, proximaEm: null, ...(recusou ? { parouEm: entrada } : {}),
    } });
    return true;
  });
  if (!reservou) return false;
  const enviar = opcoes.enviar ?? ((mensagem, previaRoleta) => enviarNaConversa(conversa.id, mensagem, "BOT", {
    respostaAtendimento: true, pararSeHumano: true, previaRoleta, respostaDirect,
  }));
  const envio = await comPreferenciaDaConversa(conversa.id, async () => await aindaComBot()
    ? enviar(recusou ? RECUSA_CONVITE : destinoDaJornada(j.token), !recusou) : null);
  if (!recusou && envio?.ok && (envio.wamid || provedorWhatsApp() === "simulador")) await associarSaidaQuente(j.token, envio.mensagemId, "linkId", !aberturaOficial);
  return true;
}

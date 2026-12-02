import type { Conversa } from "@prisma/client";
import { db } from "@/lib/db";
import { urlSite } from "@/lib/dominios";
import type { registrarEntradaJornadaRoleta } from "@/lib/jogos/jornada-roleta";
import { dentroJanela24h, temJanela24h } from "@/lib/whatsapp/canal";
import { enviarNaConversa } from "@/lib/whatsapp/conversas";
import type { RespostaWhatsAppDirect } from "@/lib/whatsapp/direct";
import { classificarRespostaAbertura, RECUSA_CONVITE } from "./convite-app-textos";

export async function tratarRespostaRoleta(
  conversa: Pick<Conversa, "id" | "clienteId" | "ultimaEntradaEm">,
  resposta: Awaited<ReturnType<typeof registrarEntradaJornadaRoleta>>,
  texto: string | null,
  aindaComBot: () => Promise<boolean>,
  encaminhar: (nota: string) => Promise<void>,
  respostaDirect?: RespostaWhatsAppDirect,
) {
  if (!resposta || !texto || resposta.antesDaPergunta) return false;
  if (resposta.tipo === "UPSELL") {
    await encaminhar(NOTA_UPSELL);
    return true;
  }
  const aceite = classificarAceiteRetomada(texto, resposta.divulgacao);
  if (!aceite && !pediuAplicacaoDePremio(texto)) return false;
  if (aceite && await responderNudgeRoleta(conversa, resposta.jogadaId, texto, aindaComBot, respostaDirect, resposta.divulgacao)) return true;
  if (resposta.divulgacao) return false;
  if (await aindaComBot()) await encaminhar("Respondeu à retomada da roleta. Confere o prêmio e ajuda a marcar por aqui.");
  return true;
}

function classificarAceiteRetomada(texto: string, divulgacao = false) {
  const abertura = classificarRespostaAbertura(texto);
  if (!divulgacao || abertura === "recusa") return abertura;
  const normal = texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[!?,.]+/g, " ").replace(/\s+/g, " ").trim();
  return /^(?:sim(?: (?:pode|quero))?|pode(?: (?:marcar|agendar|me ajudar))?|quero(?: (?:marcar|agendar|ajuda))?|bora|fechou)$/.test(normal) ? "acolheu" : null;
}

function pediuAplicacaoDePremio(texto: string) {
  const pedido = texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (/^(?:como|onde|quando|qual)\b/.test(pedido) ||
      !/\b(?:premio|roleta|voucher|desconto|beneficio)\b/.test(pedido) ||
      /\b(?:nao (?:quero|vou|preciso|pretendo)|sem)\b.*\b(?:premio|roleta|voucher|desconto|beneficio)\b/.test(pedido)) return false;
  return /\b(?:usa|aplica|resgata)\b|\b(?:quero|queria|vou|pretendo|preciso)\b.*\b(?:usar|usando|aplicar|resgatar|trocar)\b|\b(?:marcar|marca|agendar|agenda)\b.*\bcom (?:o|a|meu|minha) (?:premio|voucher|desconto|beneficio)\b/.test(pedido);
}

export const NOTA_UPSELL = "Quer deixar o próximo corte marcado depois da roleta.";

/** Responder à retomada pode levar direto ao horário, com o prêmio disponível da mesma jogada. */
export async function responderNudgeRoleta(
  conversa: Pick<Conversa, "id" | "clienteId" | "ultimaEntradaEm">,
  jogadaId: string,
  texto: string,
  aindaComBot: () => Promise<boolean>,
  respostaDirect?: RespostaWhatsAppDirect,
  divulgacao = false,
) {
  const resposta = classificarAceiteRetomada(texto, divulgacao);
  if (!resposta || !conversa.clienteId) return false;
  let mensagem = RECUSA_CONVITE;
  if (resposta === "acolheu" && divulgacao) {
    mensagem = "Bora! Qual atendimento tu quer marcar pra usar teu prêmio e que dia ou período fica melhor pra ti?";
  } else if (resposta === "acolheu") {
    const premio = await db.premioGanho.findFirst({ where: {
      jogadaId, clienteId: conversa.clienteId, status: "DISPONIVEL", tipo: { not: "CREDITO" },
      OR: [{ expiraEm: null }, { expiraEm: { gt: new Date() } }],
    }, orderBy: { id: "asc" }, select: { id: true } });
    const agenda = new URL("/c/agendar", urlSite());
    if (premio) agenda.searchParams.set("premio", premio.id);
    mensagem = `Bora! Tu consegue escolher teu horário por aqui 👇\n${agenda}`;
  }
  if (!await aindaComBot() || ((respostaDirect || temJanela24h()) && !dentroJanela24h(conversa.ultimaEntradaEm))) return false;
  return (await enviarNaConversa(conversa.id, mensagem, "BOT", { respostaAtendimento: true, pararSeHumano: true, ...(respostaDirect && { respostaDirect }) })).ok;
}

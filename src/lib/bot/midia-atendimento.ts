import { db } from "@/lib/db";
import { registroSeguroEntrevista } from "./entrevistas";
import { prepararMidia } from "./multimodal";
import type { Entrada } from "./processar";
import { pedidoDePessoa, retomarContexto } from "./triagem-atendimento";

const PEDIR_TEXTO = "Não consegui abrir esse arquivo. Me conta por texto o que tu precisa, que eu tento ajudar por aqui.";

export type CarregarMidiaEntrada = () => ReturnType<typeof prepararMidia>;

export function textoDoAudio(texto: string) {
  return texto.replace(/^\[Áudio transcrito[^\n]*\]\r?\n/i, "").trim();
}

export async function interpretarEntrada(e: Entrada, conversaId: string, carregarMidia?: CarregarMidiaEntrada) {
  const legenda = e.texto?.trim() ?? "";
  if (!e.midia || pedidoDePessoa(legenda) === "transferir") return { textoCliente: legenda, imagem: undefined, falhou: false };
  try {
    const midia = await (carregarMidia ? carregarMidia() : prepararMidia(e.midia, e.waId ?? e.telefone));
    const audioTranscrito = e.midia.tipo === "audio" ? textoDoAudio(midia.texto) : undefined;
    const textoCliente = [legenda, midia.texto].filter(Boolean).join("\n");
    if (e.wamid && e.midia.tipo === "audio") {
      await db.mensagem.updateMany({
        where: { conversaId, wamid: e.wamid, autor: "CLIENTE" },
        data: { texto: registroSeguroEntrevista(textoCliente) },
      });
    }
    return { textoCliente, imagem: midia.imagem, falhou: false, audioTranscrito };
  } catch {
    const dependeDoArquivo = /^(?:isso|isso aqui|olha (?:isso|aqui|ai|aí)|segue(?: (?:a foto|o arquivo|anexo))?|ta ai|tá aí)[.!?]*$/i.test(legenda);
    return { textoCliente: dependeDoArquivo ? "" : legenda, imagem: undefined, falhou: true };
  }
}

function trataDePagamento(assunto: string) {
  const texto = assunto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return /\b(?:comprovante|recibo|estorno|reembolso|dar baixa|ja paguei|paguei|fiz (?:o )?pix|confirmar (?:o )?pagamento|cobranca duplicada)\b/.test(texto);
}

export async function orientarMidiaIlegivel(conversaId: string, entradaId: string | undefined, texto: string, falhou: boolean) {
  if (texto && (!falhou || pedidoDePessoa(texto) === "transferir")) return null;
  const assunto = falhou && !texto ? (await retomarContexto(conversaId, entradaId, false)).assunto : "";
  const [ultima] = texto ? [] : await db.mensagem.findMany({
    where: { conversaId, autor: { in: ["BOT", "EQUIPE"] }, erro: null, criadoEm: { gte: new Date(Date.now() - 3 * 3_600_000) } },
    orderBy: [{ criadoEm: "desc" }, { id: "desc" }], take: 1, select: { autor: true, texto: true },
  });
  const aguardavaComprovante = /\b(?:manda|envia|anexa|mandar|enviar|anexar)\b.*\b(?:comprovante|recibo)\b/i.test(ultima?.texto ?? "");
  if (aguardavaComprovante || trataDePagamento(`${assunto} ${texto}`)) return {
    mensagem: "Não consegui abrir esse arquivo. Pedi pra equipe conferir o pagamento por aqui.",
    nota: "Possível comprovante ou pedido de conferência de pagamento em mídia ilegível. Verifique o original e concilie antes de dar baixa ou cobrar novamente.",
  };
  if (texto) return null;
  if (ultima?.autor === "BOT" && ultima.texto === PEDIR_TEXTO) return {
    mensagem: "Ainda não consegui abrir o arquivo. Pedi pra equipe conferir pelo WhatsApp.",
    nota: "A mídia continuou ilegível depois do pedido de descrição. Confira o original antes de agir.",
  };
  return { mensagem: PEDIR_TEXTO };
}

import { timingSafeEqual } from "node:crypto";
import { after, NextResponse } from "next/server";
import { receberMensagem } from "@/lib/bot/processar";
import { provedorWhatsApp } from "@/lib/whatsapp/canal";
import { tokenWebhookEvolution } from "@/lib/whatsapp/evolution";
import { registrarStatus } from "@/lib/whatsapp/status";
import { espelharSaidaEvolution } from "@/lib/whatsapp/saida-evolution";
import { lerMensagensEvolution, lerSaidasEvolution, lerStatusEvolution, telefoneCanonico } from "@/lib/whatsapp/webhook";

export const dynamic = "force-dynamic";

function tokenValido(recebido: string | null) {
  const a = Buffer.from(recebido ?? "");
  const b = Buffer.from(tokenWebhookEvolution());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Mensagens e status (entregue/lida) do WhatsApp nao oficial (Evolution API). Responde na hora e processa depois. */
export async function POST(req: Request) {
  if (provedorWhatsApp() !== "evolution") return new Response("Desligado", { status: 404 });
  if (!tokenValido(req.headers.get("x-barberos-token"))) return new Response("Não autorizado", { status: 401 });

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return new Response("JSON inválido", { status: 400 });
  }

  const mensagens = lerMensagensEvolution(payload);
  const saidas = lerSaidasEvolution(payload);
  const status = lerStatusEvolution(payload);
  after(async () => {
    await registrarStatus(status).catch((e) => console.error("[whatsapp] falha ao gravar status", e));
    // Registra o lote em ordem sem prender PARAR à espera da resposta anterior.
    await Promise.allSettled([...mensagens.map(async (m) => {
      try {
        await receberMensagem({ whatsappAutenticado: true, telefone: telefoneCanonico(m.waId), waId: m.waId, nomePerfil: m.nomePerfil, texto: m.texto, wamid: m.wamid, midia: m.midia });
      } catch (e) {
        console.error("[whatsapp] falha ao processar mensagem", m.wamid, e);
      }
    }), ...saidas.map(async (m) => {
      try { await espelharSaidaEvolution(m); }
      catch { console.error("[whatsapp] falha ao espelhar resposta do dispositivo"); }
    })]);
  });
  return NextResponse.json({ ok: true });
}

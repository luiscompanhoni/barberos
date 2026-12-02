import { after } from "next/server";
import { receberMensagem } from "@/lib/bot/processar";
import { configuracaoWhatsAppDirect, eventosDoDirect } from "@/lib/whatsapp/direct";
import { registrarStatus } from "@/lib/whatsapp/status";
import { assinaturaValida, lerMensagens, lerStatus, telefoneCanonico } from "@/lib/whatsapp/webhook";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const config = configuracaoWhatsAppDirect();
  if (!config) return new Response(null, { status: 404 });
  const q = new URL(req.url).searchParams;
  if (q.get("hub.mode") !== "subscribe" || q.get("hub.verify_token") !== config.desafio) {
    return new Response(null, { status: 403 });
  }
  return new Response(q.get("hub.challenge") ?? "");
}

export async function POST(req: Request) {
  const config = configuracaoWhatsAppDirect();
  if (!config) return new Response(null, { status: 404 });
  const bruto = await req.text();
  if (!assinaturaValida(bruto, req.headers.get("x-hub-signature-256"), config.segredo)) {
    return new Response(null, { status: 401 });
  }

  let payload: unknown;
  try { payload = JSON.parse(bruto); } catch { return new Response(null, { status: 400 }); }
  const eventos = eventosDoDirect(payload, config);
  const mensagens = lerMensagens(eventos).filter(m => /^\d{8,15}$/.test(m.waId));
  const status = lerStatus(eventos);
  after(async () => {
    await registrarStatus(status).catch(() => console.error("[whatsapp direct] falha ao gravar status"));
    await Promise.allSettled(mensagens.map(m => receberMensagem({
          whatsappAutenticado: true,
      telefone: telefoneCanonico(m.waId), waId: m.waId, nomePerfil: m.nomePerfil, texto: m.texto,
      wamid: m.wamid, timestampCloud: m.timestamp, whatsappDirect: true,
      midia: m.midia ? { ...m.midia, provedor: "direct" } : undefined,
    }).catch(() => console.error("[whatsapp direct] falha ao processar entrada"))));
  });
  return Response.json({ ok: true });
}

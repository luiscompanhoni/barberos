import { after, NextResponse } from "next/server";
import { receberMensagem } from "@/lib/bot/processar";
import { espelhar, lerDesconexoes, lerEcos, lerHistorico } from "@/lib/whatsapp/coexistencia";
import { marcarDesconectado } from "@/lib/whatsapp/oficial";
import { registrarStatus } from "@/lib/whatsapp/status";
import { assinaturaValida, lerMensagens, lerStatus, telefoneCanonico } from "@/lib/whatsapp/webhook";

export const dynamic = "force-dynamic";

/** Verificacao do webhook pela Meta (feita uma vez, ao cadastrar a URL). */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (token && q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === token) {
    return new Response(q.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

/**
 * Mensagens dos clientes e status (entregue/lida) do que a barbearia mandou. Responde 200 na hora
 * (a Meta reenvia se demorar) e processa depois com `after`.
 */
export async function POST(req: Request) {
  const bruto = await req.text();
  const segredo = process.env.WHATSAPP_APP_SECRET;
  if (!segredo) {
    console.error("[whatsapp] WHATSAPP_APP_SECRET não configurado: webhook recusado.");
    return new Response("Não configurado", { status: 500 });
  }
  if (!assinaturaValida(bruto, req.headers.get("x-hub-signature-256"), segredo)) {
    return new Response("Assinatura inválida", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(bruto);
  } catch {
    return new Response("JSON inválido", { status: 400 });
  }

  const mensagens = lerMensagens(payload);
  const status = lerStatus(payload);
  const ecos = lerEcos(payload);
  const historico = lerHistorico(payload);
  const desconexoes = lerDesconexoes(payload);
  after(async () => {
    await registrarStatus(status).catch((e) => console.error("[whatsapp] falha ao gravar status", e));
    // Coexistência: espelha o que aconteceu no app do celular, sem acionar o bot.
    if (ecos.length) await espelhar(ecos, { equipeAssume: true }).catch((e) => console.error("[whatsapp] falha ao espelhar ecos", e));
    if (historico.length) await espelhar(historico, { equipeAssume: false }).catch((e) => console.error("[whatsapp] falha ao gravar histórico", e));
    for (const d of desconexoes) await marcarDesconectado(d.wabaId, d.motivo).catch((e) => console.error("[whatsapp] falha ao marcar desconexão", e));
    // Registra o lote em ordem sem prender PARAR à espera da resposta anterior.
    await Promise.allSettled(mensagens.map(async (m) => {
      try {
        await receberMensagem({
          whatsappAutenticado: true,
          telefone: telefoneCanonico(m.waId),
          waId: m.waId,
          nomePerfil: m.nomePerfil,
          texto: m.texto,
          wamid: m.wamid,
          timestampCloud: m.timestamp,
          midia: m.midia,
        });
      } catch (e) {
        console.error("[whatsapp] falha ao processar mensagem", m.wamid, e);
      }
    }));
  });
  return NextResponse.json({ ok: true });
}

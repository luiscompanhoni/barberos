import { ehHomologacao } from "@/lib/ambiente";
import { telefoneCanonico } from "./webhook";

export function configuracaoWhatsAppDirect() {
  if (ehHomologacao() || process.env.WHATSAPP_DIRECT_ATENDIMENTO !== "true") return null;
  const { WHATSAPP_DIRECT_PHONE_ID: phoneId, WHATSAPP_DIRECT_WABA_ID: wabaId,
    WHATSAPP_DIRECT_APP_SECRET: segredo, WHATSAPP_DIRECT_VERIFY_TOKEN: desafio,
    WHATSAPP_DIRECT_TOKEN: token } = process.env;
  if (!phoneId || !wabaId || !segredo || !desafio || !token) return null;
  if (!/^\d+$/.test(phoneId) || !/^\d+$/.test(wabaId)) return null;
  return { phoneId, wabaId, segredo, desafio, token };
}

export type EstadoWhatsAppDirect = {
  numero: string | null;
  estado: "conectado" | "desconectado" | "indisponivel";
};

/** A linha oficial de atendimento usa credenciais diferentes do cadastro por coexistência. */
export async function estadoWhatsAppDirect(): Promise<EstadoWhatsAppDirect | null> {
  const cfg = configuracaoWhatsAppDirect();
  if (!cfg) return null;
  const versao = process.env.WHATSAPP_API_VERSION ?? "v23.0";
  const indisponivel = { estado: "indisponivel", numero: null } as const;
  if (!/^v\d+\.\d+$/.test(versao)) return indisponivel;
  try {
    const r = await fetch(`https://graph.facebook.com/${versao}/${cfg.phoneId}?fields=status,display_phone_number`, {
      headers: { Authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(3500),
      next: { revalidate: 60 },
    });
    if (!r.ok) return indisponivel;
    const dados: { status?: string; display_phone_number?: string } = await r.json();
    if (!dados.status) return indisponivel;
    return { estado: dados.status === "CONNECTED" ? "conectado" : "desconectado",
      numero: dados.display_phone_number ? telefoneCanonico(dados.display_phone_number) || null : null };
  } catch {
    return indisponivel;
  }
}

/** Mantém somente o tópico de mensagens da conta e do telefone dedicados. */
export function eventosDoDirect(bruto: unknown, config: { phoneId: string; wabaId: string }) {
  const payload = bruto as { object?: string; entry?: {
    id?: string; changes?: { field?: string; value?: { metadata?: { phone_number_id?: string } } }[];
  }[] } | null;
  if (payload?.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) return { entry: [] };
  return { entry: payload.entry.filter(e => e?.id === config.wabaId && Array.isArray(e.changes)).map(e => ({
    changes: e.changes!.filter(c => c?.field === "messages" && c.value?.metadata?.phone_number_id === config.phoneId),
  })) };
}

export type RespostaWhatsAppDirect = { waId: string; timestamp: number };

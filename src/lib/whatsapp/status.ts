/**
 * Entregue / lida / falhou nas mensagens que a barbearia mandou (webhook da API oficial e da Evolution).
 * So avanca: lida implica entregue; a primeira data vale.
 */
import { db } from "@/lib/db";
import { instanteDeAjudaAposLeitura, instanteDeAjudaQuente } from "@/lib/convites/jornada-leonel";
import { PREFIXO_QUENTE_COM_ACEITE } from "@/lib/convites/link";
import type { StatusMensagem } from "./webhook";

export async function registrarStatus(lista: StatusMensagem[]) {
  for (const s of lista) {
    const quando = new Date(s.quando ?? Date.now());
    if (s.status === "FALHOU") {
      await db.mensagem.updateMany({ where: { wamid: s.wamid, erro: null }, data: { erro: s.erro ?? "O WhatsApp não entregou a mensagem." } });
      continue;
    }
    await db.mensagem.updateMany({ where: { wamid: s.wamid, entregueEm: null }, data: { entregueEm: quando } });
    if (s.status === "LIDA") await db.$transaction(async tx => {
      const leitura = await tx.mensagem.updateMany({ where: { wamid: s.wamid, lidaEm: null }, data: { lidaEm: quando } });
      if (!leitura.count) return;
      const mensagem = await tx.mensagem.findUniqueOrThrow({ where: { wamid: s.wamid }, select: { id: true, criadoEm: true, erro: true } });
      if (mensagem.erro) return;
      await tx.jornadaConviteApp.updateMany({
        where: { linkId: mensagem.id, OR: ["appq_", "appm_", "rotf_", "rotm_", "rott_"].map(prefixo => ({ token: { startsWith: prefixo } })), parouEm: null,
          retomadas: 0, proximaEm: { not: null }, respostaEm: null, clicouEm: null, loginEm: null, entrouEm: null,
          conversa: { estado: "BOT", recusaAutomaticas: false } },
        data: { proximaEm: instanteDeAjudaAposLeitura(mensagem.criadoEm, quando) },
      });
      await tx.jornadaConviteApp.updateMany({
        where: { token: { startsWith: PREFIXO_QUENTE_COM_ACEITE }, parouEm: null, retomadas: 0,
          proximaEm: { not: null }, clicouEm: null, loginEm: null, entrouEm: null,
          OR: [{ aberturaId: mensagem.id, linkId: null, respostaEm: null }, { linkId: mensagem.id }],
          conversa: { estado: "BOT", recusaAutomaticas: false } },
        data: { proximaEm: instanteDeAjudaQuente(Math.max(+mensagem.criadoEm, +quando)) },
      });
    });
  }
}

import { BALCAO, exigirSessao } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { rota } from "@/lib/erros";
import { fotoContatoEvolution } from "@/lib/whatsapp/foto-contato";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox" };
const indisponivel = () => new Response(null, { status: 404, headers });

export const GET = rota(async (_req: Request, ctx: RouteContext<"/api/conversas/[id]/foto">) => {
  await exigirSessao(BALCAO);
  const { id } = await ctx.params;
  const conversa = await db.conversa.findUnique({
    where: { id },
    select: { telefone: true, instagramIgsid: true, ultimaEntradaEm: true, whatsappDirect: true,
      cliente: { select: { telefone: true, fotoDados: true, fotoTipo: true, excluidoEm: true } } },
  });
  if (!conversa || conversa.instagramIgsid || conversa.cliente?.excluidoEm) return indisponivel();
  const { cliente } = conversa;
  if (cliente?.telefone === conversa.telefone && cliente.fotoDados && cliente.fotoTipo &&
      ["image/jpeg", "image/png", "image/webp"].includes(cliente.fotoTipo)) {
    return new Response(new Uint8Array(cliente.fotoDados), { headers: { ...headers, "Content-Type": cliente.fotoTipo } });
  }
  if (!conversa.ultimaEntradaEm) return indisponivel();
  if (conversa.whatsappDirect && !await db.mensagem.findFirst({
    where: { conversaId: id, autor: "CLIENTE", wamid: { not: null }, NOT: { wamid: { startsWith: "wamid." } } }, select: { id: true },
  })) return indisponivel();
  const foto = await fotoContatoEvolution(conversa.telefone);
  return foto ? new Response(new Uint8Array(foto.dados), { headers: { ...headers, "Content-Type": foto.tipo } }) : indisponivel();
});

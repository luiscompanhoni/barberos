import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { exigirOrigemCliente } from "@/lib/auth/http-cliente";
import { sessaoAtual } from "@/lib/auth/sessao";
import { cookieSeguro } from "@/lib/dominios";
import { ErroNegocio, rota } from "@/lib/erros";
import { limitar } from "@/lib/limite";
import { COOKIE_STORIES, ROTAS_STORIES } from "@/lib/stories/rotas";
import { aceitarStories, pararStories, PRAZO_STORIES_SEGUNDOS, RECUSA_STORIES, registrarAberturaStories, registrarRotaStories } from "@/lib/stories/servico";
import { corpo } from "@/lib/validacao";

const visitaId = z.uuidv4().transform(valor => valor.toLowerCase());
const dados = z.discriminatedUnion("evento", [
  z.object({ evento: z.literal("abertura"), visita: visitaId }).strict(),
  z.object({ evento: z.literal("continuar"), visita: visitaId }).strict(),
  z.object({ evento: z.literal("parar") }).strict(),
  z.object({ evento: z.literal("rota"), rota: z.enum(ROTAS_STORIES), standalone: z.boolean() }).strict(),
]);
const headers = { "Cache-Control": "private, no-store" };
const semConteudo = () => new NextResponse(null, { status: 204, headers });
const acompanhamento = (acompanhando: boolean) => NextResponse.json({ acompanhando }, { headers });

function guardarEscolha(res: NextResponse, escolha: string, maxAge: number) {
  res.cookies.set(COOKIE_STORIES, escolha, { httpOnly: true, secure: cookieSeguro(), sameSite: "lax", path: "/", maxAge });
  return res;
}

export const POST = rota(async (req: NextRequest) => {
  exigirOrigemCliente(req);
  if (!req.headers.has("origin") && req.headers.get("sec-fetch-site") !== "same-origin") {
    throw new ErroNegocio("Origem da solicitação inválida.", 403);
  }
  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?";
  limitar(`stories-jornada:${ip}`, 90, 60_000);
  const b = await corpo(req, dados, { maxBytes: 256, tipoJson: true });

  if (b.evento === "abertura") {
    await registrarAberturaStories(b.visita);
    return semConteudo();
  }
  if (b.evento === "continuar") {
    const maxAge = await aceitarStories(b.visita);
    const res = semConteudo();
    return maxAge > 0 ? guardarEscolha(res, b.visita, maxAge) : res;
  }

  const escolha = req.cookies.get(COOKIE_STORIES)?.value;
  if (b.evento === "rota" && escolha === RECUSA_STORIES) return acompanhamento(false);
  const visita = visitaId.safeParse(escolha).data ?? null;
  const s = await sessaoAtual();
  const clienteId = s?.papel === "CLIENTE" ? s.clienteId : null;
  if (b.evento === "parar") {
    await pararStories(visita, clienteId);
    return guardarEscolha(semConteudo(), RECUSA_STORIES, PRAZO_STORIES_SEGUNDOS);
  }
  return acompanhamento((!s || Boolean(clienteId)) && await registrarRotaStories({ visita, clienteId, rota: b.rota, standalone: b.standalone }));
});

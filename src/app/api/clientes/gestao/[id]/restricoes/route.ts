import { NextResponse } from "next/server";
import { z } from "zod";
import { consultarRestricoes, liberarAcessoCliente } from "@/lib/agenda/restricoes-cliente";
import { BALCAO, exigirSessao } from "@/lib/auth/sessao";
import { rota } from "@/lib/erros";
import { corpoCobrancaEquipe } from "@/lib/pagamentos/http-equipe";
import { zId } from "@/lib/validacao";

type Contexto = RouteContext<"/api/clientes/gestao/[id]/restricoes">;
const entrada = z.strictObject({ motivo: z.string().trim().max(500).optional() });
const headers = { "Cache-Control": "private, no-store" };

export const GET = rota(async (_req: Request, ctx: Contexto) => {
  await exigirSessao(BALCAO);
  const id = zId.parse((await ctx.params).id);
  return NextResponse.json(await consultarRestricoes(id), { headers });
});

export const POST = rota(async (req: Request, ctx: Contexto) => {
  const s = await exigirSessao(BALCAO);
  const id = zId.parse((await ctx.params).id);
  const { motivo } = await corpoCobrancaEquipe(req, entrada);
  return NextResponse.json(await liberarAcessoCliente(id, s.usuarioId, motivo), { headers });
});

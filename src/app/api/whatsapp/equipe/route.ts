import { NextResponse } from "next/server";
import { z } from "zod";
import { exigirOrigemAutenticacao } from "@/lib/auth/http-cliente";
import { exigirSessao } from "@/lib/auth/sessao";
import { rota } from "@/lib/erros";
import { corpo, zId } from "@/lib/validacao";
import { listarAcessosWhatsAppEquipe, salvarAcessoWhatsAppEquipe } from "@/lib/whatsapp/equipe/acessos";

export const GET = rota(async () => NextResponse.json(await listarAcessosWhatsAppEquipe(await exigirSessao(["DONO"]))));

export const PATCH = rota(async (req: Request) => {
  const s = await exigirSessao(["DONO"]);
  exigirOrigemAutenticacao(req);
  const entrada = await corpo(req, z.object({ tipo: z.enum(["usuario", "limpeza"]), id: zId, ativo: z.boolean() }).strict());
  await salvarAcessoWhatsAppEquipe(s, entrada, entrada.ativo);
  return NextResponse.json({ ok: true });
});

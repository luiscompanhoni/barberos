import { NextResponse } from "next/server";
import { exigirPermissao } from "@/lib/auth/permissoes";
import { GESTAO, exigirSessao } from "@/lib/auth/sessao";
import { rota } from "@/lib/erros";
import { painelCustosDigitais } from "@/lib/financeiro/custos-digitais";
import { zMes } from "@/lib/financeiro/schemas";

export const dynamic = "force-dynamic";

export const GET = rota(async (req: Request) => {
  await exigirPermissao(await exigirSessao(GESTAO), "lucro");
  const mes = zMes.parse(new URL(req.url).searchParams.get("mes"));
  return NextResponse.json(await painelCustosDigitais(mes));
});


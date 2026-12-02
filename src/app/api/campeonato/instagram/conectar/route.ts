import { NextResponse, type NextRequest } from "next/server";
import { exigirSessao } from "@/lib/auth/sessao";
import { tokenDoCookie } from "@/lib/auth/token";
import { ErroNegocio } from "@/lib/erros";
import { instagramCampeonatoConfigurado } from "@/lib/campeonato/instagram";
import { exigirDestinoInstagram } from "@/lib/campeonato/instagram-store";
import { criarEstadoOAuthInstagram, DURACAO_ESTADO_OAUTH, urlAutorizacaoInstagram } from "@/lib/campeonato/instagram/oauth";
import { cabecalhosPrivados, campeonatoAceitaOAuthInstagram, escreverCookieOAuth } from "@/lib/campeonato/instagram/rotas";

export async function GET(req: NextRequest) {
  if (!campeonatoAceitaOAuthInstagram()) return new NextResponse(null, { status: 404, headers: cabecalhosPrivados });
  const origem = req.headers.get("sec-fetch-site");
  if (origem === "cross-site" || origem === "same-site") {
    return new NextResponse(null, { status: 403, headers: cabecalhosPrivados });
  }

  try {
    const sessao = await exigirSessao();
    const token = tokenDoCookie(req.cookies);
    if (!token) return new NextResponse(null, { status: 401, headers: cabecalhosPrivados });

    const destinos = req.nextUrl.searchParams.getAll("destino");
    const destino = destinos[0] ?? "PESSOAL";
    if (destinos.length > 1 || (destino !== "PESSOAL" && destino !== "BLACK")) {
      return new NextResponse(null, { status: 400, headers: cabecalhosPrivados });
    }
    if (destino === "BLACK" && sessao.papel !== "DONO") {
      return new NextResponse(null, { status: 403, headers: cabecalhosPrivados });
    }
    await exigirDestinoInstagram(sessao, destino);
    if (!instagramCampeonatoConfigurado()) {
      return NextResponse.json({ erro: "A conexão com o Instagram precisa ser configurada." }, { status: 503, headers: cabecalhosPrivados });
    }

    const { state, cookie } = criarEstadoOAuthInstagram(destino, token);
    const resposta = NextResponse.redirect(urlAutorizacaoInstagram(state), { status: 303, headers: cabecalhosPrivados });
    return escreverCookieOAuth(resposta, cookie, DURACAO_ESTADO_OAUTH);
  } catch (e) {
    return new NextResponse(null, { status: e instanceof ErroNegocio ? e.status : 500, headers: cabecalhosPrivados });
  }
}

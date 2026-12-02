import { NextResponse, type NextRequest } from "next/server";
import { exigirSessao } from "@/lib/auth/sessao";
import { tokenDoCookie } from "@/lib/auth/token";
import { exigirDestinoInstagram, vincularContaInstagram } from "@/lib/campeonato/instagram-store";
import { COOKIE_OAUTH_INSTAGRAM_CAMPEONATO, lerEstadoOAuthInstagram, trocarCodigoInstagram } from "@/lib/campeonato/instagram/oauth";
import { cabecalhosPrivados, campeonatoAceitaOAuthInstagram, retornarAoCampeonato } from "@/lib/campeonato/instagram/rotas";

export async function GET(req: NextRequest) {
  if (!campeonatoAceitaOAuthInstagram()) return new NextResponse(null, { status: 404, headers: cabecalhosPrivados });

  try {
    const sessao = await exigirSessao();
    const token = tokenDoCookie(req.cookies);
    if (!token) return retornarAoCampeonato("falha");

    const nonces = req.nextUrl.searchParams.getAll("state");
    const cookie = req.cookies.get(COOKIE_OAUTH_INSTAGRAM_CAMPEONATO)?.value;
    const destino = nonces.length === 1 ? lerEstadoOAuthInstagram(nonces[0], cookie, token) : null;
    if (!destino || (destino === "BLACK" && sessao.papel !== "DONO")) return retornarAoCampeonato("falha");

    if (req.nextUrl.searchParams.has("error")) return retornarAoCampeonato("cancelado");
    const codigos = req.nextUrl.searchParams.getAll("code");
    if (codigos.length !== 1) return retornarAoCampeonato("falha");

    await exigirDestinoInstagram(sessao, destino);
    const credencial = await trocarCodigoInstagram(codigos[0]);
    await vincularContaInstagram(sessao, { destino, ...credencial });
    return retornarAoCampeonato("conectado");
  } catch {
    return retornarAoCampeonato("falha");
  }
}

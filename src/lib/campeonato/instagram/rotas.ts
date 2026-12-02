import { NextResponse } from "next/server";
import { urlPainel } from "@/lib/dominios";
import { CAMINHO_RETORNO_INSTAGRAM } from "./configuracao";
import { COOKIE_OAUTH_INSTAGRAM_CAMPEONATO } from "./oauth";

export const cabecalhosPrivados = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
export const campeonatoAceitaOAuthInstagram = () => process.env.CAMPEONATO_HABILITADO === "true";

export function escreverCookieOAuth(resposta: NextResponse, value: string, maxAge: number) {
  resposta.cookies.set(COOKIE_OAUTH_INSTAGRAM_CAMPEONATO, value, {
    httpOnly: true, secure: true, sameSite: "lax", path: CAMINHO_RETORNO_INSTAGRAM, maxAge,
  });
  return resposta;
}

export function retornarAoCampeonato(status: "conectado" | "cancelado" | "falha") {
  const url = new URL("/campeonato", urlPainel());
  url.searchParams.set("instagram", status);
  const resposta = NextResponse.redirect(url, { status: 303, headers: cabecalhosPrivados });
  return escreverCookieOAuth(resposta, "", 0);
}

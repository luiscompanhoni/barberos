import type { Metadata } from "next";
import { urlSite } from "@/lib/dominios";
import type { SegmentoLeonel } from "./jornada-leonel";

const prefixos = { quente: "appq2", morno: "appm", frio: "rotf", muitoFrio: "rotm" } as const;
export const PREFIXO_QUENTE_COM_ACEITE = `${prefixos.quente}_`;
export const tokenDaJornada = (segmento: SegmentoLeonel, sufixo: string) => `${prefixos[segmento]}_${sufixo}`;
export const CAMPANHA_TESTE_FRIO = "teste-automatico-leonel-frio";
export const PREFIXO_TESTE_FRIO = "rott_";
export const ehTokenTesteFrio = (token: string) => /^rott_[a-f0-9]{32}$/.test(token);
const PREFIXO_CAMPANHA_TESTE_FRIO = CAMPANHA_TESTE_FRIO + "-";
export const idReenvioTesteFrio = (token: string) => ehTokenTesteFrio(token)
  ? PREFIXO_CAMPANHA_TESTE_FRIO + token.slice(PREFIXO_TESTE_FRIO.length) : null;
export const campanhaDeTesteFrio = (id: string) => id === CAMPANHA_TESTE_FRIO
  || (id.startsWith(PREFIXO_CAMPANHA_TESTE_FRIO) && /^[a-f0-9]{32}$/.test(id.slice(PREFIXO_CAMPANHA_TESTE_FRIO.length)));
export const tokenDeConvite = (token: string) => /^(?:app|appq2?|appm|rotf|rotm|rott)_[a-f0-9]{32}$/.test(token);
export const ehJornadaComRoleta = (token: string) => /^rot[fmt]_[a-f0-9]{32}$/.test(token);
export const ehJornadaLeonel = (token: string) => tokenDeConvite(token) && !token.startsWith("app_");

export const ehJornadaQuenteComAceite = (token: string) => token.startsWith(PREFIXO_QUENTE_COM_ACEITE) && tokenDeConvite(token);

export function permiteRoletaTeste(token: string, campanha: { id: string; status: string; jogo: { tipo: string } | null }, lote: number) {
  const reenvioId = idReenvioTesteFrio(token);
  return reenvioId !== null && (campanha.id === CAMPANHA_TESTE_FRIO || campanha.id === reenvioId)
    && campanha.status === "PAUSADA" && lote === 0 && campanha.jogo?.tipo === "ROLETA";
}

export function destinoDaJornada(token: string) {
  return ehJornadaComRoleta(token) ? new URL(`/c/r/${token}`, urlSite()).href : enderecoDoConvite(token);
}

export function enderecoDoConvite(token?: string, voltar?: string) {
  const url = new URL("/c/entrar", urlSite());
  if (token) url.searchParams.set("convite", token);
  else url.searchParams.set("confirmar", "1");
  if (voltar) url.searchParams.set("voltar", voltar);
  return url.href;
}

export function linkPublicoApp(texto: string) {
  if (texto === urlSite() || texto === enderecoDoConvite()) return true;
  return [urlSite() + "/c/entrar?convite=", urlSite() + "/c/r/"]
    .some(prefixo => texto.startsWith(prefixo) && tokenDeConvite(texto.slice(prefixo.length)));
}

export function previaConvite(token?: string): Metadata {
  const url = enderecoDoConvite(token);
  return { title: "App da Black Barber", robots: { index: false, follow: false }, alternates: { canonical: url }, openGraph: {
    url,
    title: "App da Black Barber", description: "Escolha seu barbeiro e peça seu próximo horário pelo celular.",
    images: [{ url: urlSite() + "/brand/black/previa-convite-app-v2.png", width: 1200, height: 630, type: "image/png", alt: "Black Barber" }],
  } };
}

export function previaDaRoleta(token: string): Metadata {
  const url = destinoDaJornada(token);
  const title = "Roleta da Black Barber";
  const description = "Abre o teu convite e gira a roleta da Black.";
  return { title, description, robots: { index: false, follow: false }, alternates: { canonical: url }, openGraph: {
    url, title, description,
    images: [{ url: urlSite() + "/brand/black/previa-roleta-ygor-v1.jpg", width: 1200, height: 630, type: "image/jpeg", alt: "Ygor apoiado na roleta da Black Barber" }],
  } };
}

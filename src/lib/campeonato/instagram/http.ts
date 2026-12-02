import { z } from "zod";
import { InstagramCampeonatoErro, ORIGEM_GRAFO_INSTAGRAM, type ConfiguracaoInstagram } from "./configuracao";

const erroMeta = z.object({ error: z.object({ code: z.number().optional(), is_transient: z.boolean().optional() }) });
const codigosLimite = new Set([4, 17, 32, 613, 80000, 80002]);
const codigosPermissao = new Set([10, 102, 190, 200]);

export function urlGrafoInstagram(cfg: ConfiguracaoInstagram, caminho: string, params: Record<string, string>) {
  const url = new URL(`/${cfg.versao}/${caminho}`, ORIGEM_GRAFO_INSTAGRAM);
  url.search = new URLSearchParams(params).toString();
  return url;
}

export function urlCredencialInstagram(caminho: "/access_token" | "/refresh_access_token", params: Record<string, string>) {
  const url = new URL(caminho, ORIGEM_GRAFO_INSTAGRAM);
  url.search = new URLSearchParams(params).toString();
  return url;
}

export function usarBearer(token: string): RequestInit {
  return { headers: { authorization: `Bearer ${token}` } };
}

export async function lerRespostaMeta(url: URL, init?: RequestInit): Promise<unknown> {
  let resposta: Response;
  try {
    resposta = await fetch(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000) });
  } catch {
    throw new InstagramCampeonatoErro("indisponivel");
  }

  let corpo: unknown;
  try {
    corpo = await resposta.json();
  } catch {
    // Mesmo uma resposta sem JSON pode carregar um status significativo.
  }
  const erro = erroMeta.safeParse(corpo);
  const code = erro.success ? erro.data.error.code : undefined;
  if (resposta.status === 429 || (code !== undefined && codigosLimite.has(code))) throw new InstagramCampeonatoErro("limite", code);
  if (resposta.status === 401 || resposta.status === 403 || (code !== undefined && codigosPermissao.has(code))) {
    throw new InstagramCampeonatoErro("permissao", code);
  }
  if (resposta.status >= 500 || (erro.success && erro.data.error.is_transient)) throw new InstagramCampeonatoErro("indisponivel", code);
  if (!resposta.ok || erro.success || corpo === undefined) throw new InstagramCampeonatoErro("resposta", code);
  return corpo;
}

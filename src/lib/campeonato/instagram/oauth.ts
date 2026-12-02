import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { exigirConfiguracaoInstagram, InstagramCampeonatoErro, PERMISSOES_INSTAGRAM } from "./configuracao";
import { cifrarTokenInstagram, idInstagram, lerTokenInstagram, tokenInstagram, type ContaInstagram } from "./credenciais";
import { lerRespostaMeta, urlCredencialInstagram, urlGrafoInstagram, usarBearer } from "./http";

export const COOKIE_OAUTH_INSTAGRAM_CAMPEONATO = "__Secure-barberos_campeonato_ig";
export const DURACAO_ESTADO_OAUTH = 10 * 60;

const destinoInstagram = z.enum(["PESSOAL", "BLACK"]);
export type DestinoInstagram = z.infer<typeof destinoInstagram>;

const formatoNonce = /^[\w-]{43}$/;
const estadoOAuth = z.object({
  state: z.string().regex(formatoNonce),
  destino: destinoInstagram,
  expira: z.number().int().positive(),
});

function assinarEstado(payload: string, sessao: string) {
  const { chaveToken } = exigirConfiguracaoInstagram();
  return createHmac("sha256", chaveToken).update("barberos:campeonato:instagram:oauth:v1\0")
    .update(sessao).update("\0").update(payload).digest();
}

export function criarEstadoOAuthInstagram(destino: DestinoInstagram, sessao: string, agora = new Date()) {
  const state = randomBytes(32).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ state, destino, expira: agora.getTime() + DURACAO_ESTADO_OAUTH * 1000 })).toString("base64url");
  const assinatura = assinarEstado(payload, sessao).toString("base64url");
  return { state, cookie: `${payload}.${assinatura}` };
}

export function lerEstadoOAuthInstagram(state: string, cookie: string | undefined, sessao: string, agora = new Date()): DestinoInstagram | null {
  if (!cookie || !sessao || !formatoNonce.test(state)) return null;
  const envelope = /^([\w-]{1,512})\.([\w-]{43})$/.exec(cookie);
  if (!envelope) return null;

  const [, payload, assinatura] = envelope;
  if (!timingSafeEqual(assinarEstado(payload, sessao), Buffer.from(assinatura, "base64url"))) return null;
  try {
    const dados = estadoOAuth.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (agora.getTime() >= dados.expira || !timingSafeEqual(Buffer.from(dados.state), Buffer.from(state))) return null;
    return dados.destino;
  } catch {
    return null;
  }
}

export function urlAutorizacaoInstagram(state: string) {
  const cfg = exigirConfiguracaoInstagram();
  const url = new URL("https://www.instagram.com/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: cfg.id, redirect_uri: cfg.uri, response_type: "code", state,
    scope: PERMISSOES_INSTAGRAM.join(","), enable_fb_login: "false", force_reauth: "true",
  }).toString();
  return url;
}

const retornoCurto = z.object({
  access_token: tokenInstagram,
  permissions: z.union([z.string(), z.array(z.string())]).optional(),
});
const retornoLongo = z.object({
  access_token: tokenInstagram,
  expires_in: z.number().int().positive().max(90 * 86_400),
});
const retornoPerfil = z.object({
  id: idInstagram.optional(),
  user_id: idInstagram,
  username: z.string().regex(/^[A-Za-z0-9_.]{1,30}$/),
  account_type: z.string().optional(),
});

/** A documentação traz o envelope data. Algumas respostas retornam apenas o objeto. */
function respostaIndividual<T extends z.ZodType>(schema: T, resposta: unknown): z.infer<T> {
  const envelope = z.object({ data: z.array(z.unknown()).optional() }).safeParse(resposta);
  if (!envelope.success) throw new InstagramCampeonatoErro("resposta");
  const itens = envelope.data.data;
  const direto = schema.safeParse(resposta);
  if (!itens && direto.success) return direto.data;

  if (itens?.length === 1 && !direto.success) {
    const unico = schema.safeParse(itens[0]);
    if (unico.success) return unico.data;
  }
  throw new InstagramCampeonatoErro("resposta");
}

export async function trocarCodigoInstagram(codigo: string, agora = new Date()) {
  const cfg = exigirConfiguracaoInstagram();
  if (!/^[A-Za-z0-9._~-]{1,2048}$/.test(codigo)) throw new InstagramCampeonatoErro("permissao");

  const body = new FormData();
  body.set("client_id", cfg.id);
  body.set("client_secret", cfg.segredo);
  body.set("grant_type", "authorization_code");
  body.set("redirect_uri", cfg.uri);
  body.set("code", codigo);
  const curto = respostaIndividual(retornoCurto, await lerRespostaMeta(
    new URL("https://api.instagram.com/oauth/access_token"), { method: "POST", body },
  ));

  const permissoes = typeof curto.permissions === "string" ? curto.permissions.split(/[\s,]+/) : curto.permissions;
  if (permissoes && !PERMISSOES_INSTAGRAM.every((permissao) => permissoes.includes(permissao))) {
    throw new InstagramCampeonatoErro("permissao");
  }

  const longo = respostaIndividual(retornoLongo, await lerRespostaMeta(urlCredencialInstagram("/access_token", {
    grant_type: "ig_exchange_token", client_secret: cfg.segredo, access_token: curto.access_token,
  })));
  const opcoes = usarBearer(longo.access_token);
  const perfil = respostaIndividual(retornoPerfil, await lerRespostaMeta(
    urlGrafoInstagram(cfg, "me", { fields: "id,user_id,username,account_type" }), opcoes,
  ));
  if (perfil.account_type && !["BUSINESS", "MEDIA_CREATOR"].includes(perfil.account_type.toUpperCase())) {
    throw new InstagramCampeonatoErro("permissao");
  }

  if (!permissoes) {
    const prova = await lerRespostaMeta(urlGrafoInstagram(cfg, `${perfil.user_id}/insights`, {
      metric: "views", period: "day", metric_type: "total_value",
    }), opcoes);
    if (!z.object({ data: z.array(z.unknown()) }).safeParse(prova).success) throw new InstagramCampeonatoErro("resposta");
  }
  return {
    igId: perfil.user_id, username: perfil.username.toLowerCase(),
    tokenCifrado: cifrarTokenInstagram(perfil.user_id, longo.access_token, perfil.id),
    expiraEm: new Date(agora.getTime() + longo.expires_in * 1000),
  };
}

export async function renovarTokenInstagram(conta: ContaInstagram, agora = new Date()) {
  const credencial = lerTokenInstagram(conta);
  const retorno = respostaIndividual(retornoLongo, await lerRespostaMeta(urlCredencialInstagram("/refresh_access_token", {
    grant_type: "ig_refresh_token", access_token: credencial.token,
  })));
  return {
    tokenCifrado: cifrarTokenInstagram(conta.igId, retorno.access_token, credencial.appId),
    expiraEm: new Date(agora.getTime() + retorno.expires_in * 1000),
  };
}

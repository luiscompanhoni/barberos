import { z } from "zod";
import { exigirConfiguracaoInstagram, InstagramCampeonatoErro } from "./configuracao";
import { idInstagram, lerTokenInstagram, type ContaInstagram } from "./credenciais";
import { lerRespostaMeta, urlGrafoInstagram, usarBearer } from "./http";

export { instagramCampeonatoConfigurado, InstagramCampeonatoErro } from "./configuracao";
export type { ContaInstagram } from "./credenciais";
export { renovarTokenInstagram } from "./oauth";

export type ReelInstagram = {
  id: string;
  shortcode: string;
  permalink: string;
  publicadoEm: Date;
};

const perfilInstagram = new Set(["instagram.com", "www.instagram.com", "m.instagram.com"]);
const formatoShortcode = /^[A-Za-z0-9_-]{1,32}$/;
const formatoReel = /^(?:\/[A-Za-z0-9_.]{1,30})?\/reels?\/([A-Za-z0-9_-]{1,32})\/?$/;
const formatoFeed = /^\/p\/([A-Za-z0-9_-]{1,32})\/?$/;
const camposMidia = "id,permalink,shortcode,timestamp,media_type,owner,is_shared_to_feed";
const limitePaginas = 6;
const tamanhoPagina = "50";

function caminhoInstagram(link: string): string | null {
  try {
    const url = new URL(link.trim());
    if (url.protocol !== "https:" || !perfilInstagram.has(url.hostname) || url.port || url.username || url.password) return null;
    return url.pathname;
  } catch {
    return null;
  }
}

function linkReel(shortcode: string) {
  return { shortcode, permalink: `https://www.instagram.com/reel/${shortcode}/` };
}

export function normalizarUrlReelInstagram(input: string) {
  const shortcode = formatoReel.exec(caminhoInstagram(input) ?? "")?.[1];
  return shortcode ? linkReel(shortcode) : null;
}

const midia = z.object({
  id: idInstagram,
  shortcode: z.string().regex(formatoShortcode).optional(),
  permalink: z.string(),
  timestamp: z.string(),
  media_type: z.string(),
  owner: z.union([idInstagram, z.object({ id: idInstagram })]).nullish(),
  is_shared_to_feed: z.boolean().optional(),
});

function validarReel(resposta: unknown, conta: ContaInstagram, appId?: string): ReelInstagram | null {
  const r = midia.safeParse(resposta);
  if (!r.success) return null;
  const m = r.data;
  const owner = typeof m.owner === "string" ? m.owner : m.owner?.id;
  if (!owner || (owner !== conta.igId && owner !== appId) || m.media_type !== "VIDEO") return null;

  // O Instagram Login não expõe media_product_type. Algumas mídias Reel usam permalink de Feed.
  const url = normalizarUrlReelInstagram(m.permalink);
  const codigoFeed = m.is_shared_to_feed !== undefined ? formatoFeed.exec(caminhoInstagram(m.permalink) ?? "")?.[1] : undefined;
  const codigo = url?.shortcode ?? codigoFeed;
  if (!codigo || (m.shortcode && m.shortcode !== codigo)) return null;
  const publicadoEm = new Date(m.timestamp);
  if (!Number.isFinite(publicadoEm.getTime())) return null;
  return { id: m.id, ...linkReel(codigo), publicadoEm };
}

const paginaMidia = z.object({
  data: z.array(z.unknown()),
  paging: z.object({
    next: z.string().optional(),
    cursors: z.object({ after: z.string().optional() }).optional(),
  }).optional(),
});

function proximoCursor(pagina: z.infer<typeof paginaMidia>, endpoint: URL) {
  const proximo = pagina.paging?.next;
  if (!proximo) return null;
  try {
    const url = new URL(proximo);
    if (url.origin === endpoint.origin && url.pathname === endpoint.pathname && !url.username && !url.password) {
      const cursor = pagina.paging?.cursors?.after ?? url.searchParams.get("after");
      if (cursor && /^[A-Za-z0-9._~+/=-]{1,4096}$/.test(cursor)) return cursor;
    }
  } catch {
    // A URL do provedor é apenas validada. A requisição usa a origem fixa e o cursor.
  }
  throw new InstagramCampeonatoErro("resposta");
}

async function* lerPaginasDeReels(conta: ContaInstagram) {
  const cfg = exigirConfiguracaoInstagram();
  const credencial = lerTokenInstagram(conta);
  const opcoes = usarBearer(credencial.token);
  const caminho = `${conta.igId}/media`;
  const campos = { fields: camposMidia, limit: tamanhoPagina };
  const vistos = new Set<string>();
  let cursor: string | null = null;

  for (let i = 0; i < limitePaginas; i += 1) {
    const url = urlGrafoInstagram(cfg, caminho, cursor ? { ...campos, after: cursor } : campos);
    const pagina = paginaMidia.safeParse(await lerRespostaMeta(url, opcoes));
    if (!pagina.success) throw new InstagramCampeonatoErro("resposta");
    const reels = pagina.data.data.map((item) => validarReel(item, conta, credencial.appId));
    yield reels.filter((reel) => reel !== null);

    cursor = proximoCursor(pagina.data, url);
    if (!cursor) return;
    if (vistos.has(cursor)) throw new InstagramCampeonatoErro("resposta");
    vistos.add(cursor);
  }
  throw new InstagramCampeonatoErro("limite");
}

export async function listarReelsInstagram(conta: ContaInstagram): Promise<ReelInstagram[]> {
  const reels = new Map<string, ReelInstagram>();
  for await (const pagina of lerPaginasDeReels(conta)) {
    for (const reel of pagina) reels.set(reel.id, reel);
  }
  return [...reels.values()];
}

export async function buscarReelInstagram(conta: ContaInstagram, url: string): Promise<ReelInstagram | null> {
  const reel = normalizarUrlReelInstagram(url);
  if (!reel) return null;
  for await (const pagina of lerPaginasDeReels(conta)) {
    const encontrado = pagina.find((m) => m.shortcode === reel.shortcode);
    if (encontrado) return encontrado;
  }
  return null;
}

const metricas = {
  views: "views",
  likes: "likes",
  comments: "comments",
  shares: "shares",
  saved: "saved",
  reach: "reach",
  tempoMedioMs: "ig_reels_avg_watch_time",
} as const;
export type InsightsInstagram = Record<keyof typeof metricas, number | null>;

const metrica = z.object({
  name: z.string(),
  period: z.string().optional(),
  values: z.array(z.object({ value: z.unknown() })).optional(),
  total_value: z.object({ value: z.unknown() }).optional(),
});
const retornoInsights = z.object({ data: z.array(metrica) });

export async function coletarInsightsInstagram(conta: ContaInstagram, mediaId: string): Promise<InsightsInstagram> {
  if (!idInstagram.safeParse(mediaId).success) throw new InstagramCampeonatoErro("midia");
  const cfg = exigirConfiguracaoInstagram();
  const credencial = lerTokenInstagram(conta);
  const opcoes = usarBearer(credencial.token);
  const objeto = await lerRespostaMeta(urlGrafoInstagram(cfg, mediaId, { fields: camposMidia }), opcoes);
  if (validarReel(objeto, conta, credencial.appId)?.id !== mediaId) throw new InstagramCampeonatoErro("midia");

  const url = urlGrafoInstagram(cfg, `${mediaId}/insights`, { metric: Object.values(metricas).join(",") });
  let retorno: unknown;
  try {
    retorno = await lerRespostaMeta(url, opcoes);
  } catch (erro) {
    if (!(erro instanceof InstagramCampeonatoErro) || erro.codigo !== "resposta" || erro.codigoMeta !== 100) throw erro;
    // A versão pode recusar uma métrica auxiliar. Preserve o indicador do placar.
    url.searchParams.set("metric", metricas.views);
    retorno = await lerRespostaMeta(url, opcoes);
  }

  const leitura = retornoInsights.safeParse(retorno);
  if (!leitura.success) throw new InstagramCampeonatoErro("resposta");
  const dados = leitura.data.data;
  function valor(nome: string) {
    const itens = dados.filter((item) => item.name === nome && (!item.period || item.period === "lifetime"));
    if (itens.length !== 1) return null;
    const [item] = itens;
    return numeroDaMetrica(item.total_value?.value ?? (item.values?.length === 1 ? item.values[0].value : undefined));
  }
  return {
    views: valor(metricas.views), likes: valor(metricas.likes), comments: valor(metricas.comments),
    shares: valor(metricas.shares), saved: valor(metricas.saved), reach: valor(metricas.reach),
    tempoMedioMs: valor(metricas.tempoMedioMs),
  };
}

function numeroDaMetrica(valor: unknown): number | null {
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 0 ? valor : null;
}

/** A Meta recebe as duas pontas inclusivas. O chamador define o fuso via datas. */
export async function coletarViewsDaContaInstagram(conta: ContaInstagram, desde: Date, ate: Date): Promise<number | null> {
  const since = Math.ceil(desde.getTime() / 1000);
  const until = Math.ceil(ate.getTime() / 1000) - 1;
  if (!Number.isSafeInteger(since) || !Number.isSafeInteger(until) || since > until) {
    throw new InstagramCampeonatoErro("resposta");
  }
  const cfg = exigirConfiguracaoInstagram();
  const credencial = lerTokenInstagram(conta);
  const url = urlGrafoInstagram(cfg, `${conta.igId}/insights`, {
    metric: "views", period: "day", metric_type: "total_value", since: String(since), until: String(until),
  });
  const leitura = retornoInsights.safeParse(await lerRespostaMeta(url, usarBearer(credencial.token)));
  if (!leitura.success) throw new InstagramCampeonatoErro("resposta");

  const dias = leitura.data.data.filter((item) => item.name === "views" && (!item.period || item.period === "day"));
  return dias.length === 1 ? numeroDaMetrica(dias[0].total_value?.value) : null;
}

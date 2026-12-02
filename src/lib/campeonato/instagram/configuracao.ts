import { urlPainel } from "@/lib/dominios";

export const CAMINHO_RETORNO_INSTAGRAM = "/api/campeonato/instagram/retorno";
export const ORIGEM_GRAFO_INSTAGRAM = "https://graph.instagram.com";

export const PERMISSOES_INSTAGRAM = [
  "instagram_business_basic",
  "instagram_business_manage_insights",
];

type CodigoInstagram = "configuracao" | "permissao" | "limite" | "indisponivel" | "resposta" | "midia";

const mensagem: Record<CodigoInstagram, string> = {
  configuracao: "A conexão com o Instagram precisa ser configurada.",
  permissao: "Verifique a autorização da conta profissional no Instagram.",
  limite: "O limite da leitura do Instagram foi atingido. Tente novamente mais tarde.",
  indisponivel: "O Instagram está indisponível para esta leitura. Tente novamente mais tarde.",
  resposta: "O Instagram não confirmou os dados desta leitura.",
  midia: "Confirme se o Reel foi publicado pela conta cadastrada.",
};

export class InstagramCampeonatoErro extends Error {
  constructor(public codigo: CodigoInstagram, public codigoMeta?: number) {
    super(mensagem[codigo]);
    this.name = "InstagramCampeonatoErro";
  }
}

export function configuracaoInstagram() {
  const id = process.env.CAMPEONATO_INSTAGRAM_APP_ID ?? "";
  const segredo = process.env.CAMPEONATO_INSTAGRAM_APP_SECRET ?? "";
  const uri = process.env.CAMPEONATO_INSTAGRAM_REDIRECT_URI ?? "";
  const versao = process.env.CAMPEONATO_INSTAGRAM_GRAPH_VERSION ?? "";
  const chave = process.env.CAMPEONATO_INSTAGRAM_TOKEN_KEY ?? "";
  if (!/^\d{1,30}$/.test(id) || !/^\S{8,512}$/.test(segredo) || !/^v\d{1,3}\.0$/.test(versao)) return null;
  if (!/^[A-Za-z0-9_-]{43}$/.test(chave)) return null;
  const chaveToken = Buffer.from(chave, "base64url");
  if (chaveToken.length !== 32 || chaveToken.toString("base64url") !== chave) return null;

  try {
    const retorno = new URL(uri);
    if (retorno.protocol !== "https:" || retorno.origin !== new URL(urlPainel()).origin) return null;
    if (retorno.pathname !== CAMINHO_RETORNO_INSTAGRAM && retorno.pathname !== `${CAMINHO_RETORNO_INSTAGRAM}/`) return null;
    if (retorno.username || retorno.password || retorno.search || retorno.hash) return null;
    return { id, segredo, uri: retorno.href, versao, chaveToken };
  } catch {
    return null;
  }
}

export type ConfiguracaoInstagram = NonNullable<ReturnType<typeof configuracaoInstagram>>;

export function exigirConfiguracaoInstagram(): ConfiguracaoInstagram {
  const cfg = configuracaoInstagram();
  if (!cfg) throw new InstagramCampeonatoErro("configuracao");
  return cfg;
}

export function instagramCampeonatoConfigurado(): boolean {
  return configuracaoInstagram() !== null;
}

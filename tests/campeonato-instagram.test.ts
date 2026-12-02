import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buscarReelInstagram,
  coletarInsightsInstagram,
  coletarViewsDaContaInstagram,
  normalizarUrlReelInstagram,
  renovarTokenInstagram,
} from "@/lib/campeonato/instagram";
import { cifrarTokenInstagram } from "@/lib/campeonato/instagram/credenciais";
import {
  criarEstadoOAuthInstagram,
  lerEstadoOAuthInstagram,
  trocarCodigoInstagram,
  urlAutorizacaoInstagram,
} from "@/lib/campeonato/instagram/oauth";

const contaId = "17841465408350888";
const idDoApp = "9220814146551504";
const outroId = "17841445527684492";
const midiaId = "17999305451014820";
const agora = new Date("2026-11-26T16:45:00Z");
const retorno = "https://painel.example.com/api/campeonato/instagram/retorno";
const senhaApp = "app-secret-dummy";
const token = "ig-token-dummy";
const perm = "instagram_business_basic,instagram_business_manage_insights";
const cookiesSessao = "cookie-sessao-dummy";
const fetchMeta = vi.fn<typeof fetch>();

function conta() {
  return { igId: contaId, tokenCifrado: cifrarTokenInstagram(contaId, token, idDoApp) };
}

function reel(owner = idDoApp, shortcode = "DQm_x3-Q_ab") {
  return {
    id: midiaId, owner: { id: owner }, media_type: "VIDEO",
    permalink: `https://www.instagram.com/reel/${shortcode}/`,
    shortcode, timestamp: "2026-11-26T14:30:00+0000",
  };
}

function requisicao(indice = 0) {
  const [u, init] = fetchMeta.mock.calls[indice]!;
  return { u: new URL(String(u)), init };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("APP_URL", "https://painel.example.com");
  vi.stubEnv("PAINEL_URL", "https://painel.example.com");
  vi.stubEnv("CAMPEONATO_INSTAGRAM_APP_ID", "9255774994850838");
  vi.stubEnv("CAMPEONATO_INSTAGRAM_APP_SECRET", senhaApp);
  vi.stubEnv("CAMPEONATO_INSTAGRAM_REDIRECT_URI", retorno);
  vi.stubEnv("CAMPEONATO_INSTAGRAM_GRAPH_VERSION", "v27.0");
  vi.stubEnv("CAMPEONATO_INSTAGRAM_TOKEN_KEY", Buffer.alloc(32, 173).toString("base64url"));
  vi.stubGlobal("fetch", fetchMeta);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("consentimento do Instagram", () => {
  it("solicita somente leitura no redirect cadastrado", () => {
    const { state } = criarEstadoOAuthInstagram("BLACK", cookiesSessao, agora);
    const auth = urlAutorizacaoInstagram(state);
    expect(auth.origin + auth.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(auth.searchParams.get("redirect_uri")).toBe(retorno);
    expect(auth.searchParams.get("scope")).toBe(perm);
    expect(auth.searchParams.get("response_type")).toBe("code");
    expect(auth.searchParams.get("state")).toBe(state);
    expect(auth.toString()).not.toContain(senhaApp);
  });

  it("vincula o nonce ao cookie de sessão exato e expira o estado", () => {
    const { state, cookie } = criarEstadoOAuthInstagram("BLACK", cookiesSessao, agora);
    expect(lerEstadoOAuthInstagram(state, cookie, cookiesSessao, agora)).toBe("BLACK");
    expect(lerEstadoOAuthInstagram(state, cookie, "nova-sessao-dummy", agora)).toBeNull();
    expect(lerEstadoOAuthInstagram(state, cookie, cookiesSessao, new Date("2026-11-26T17:01:00Z"))).toBeNull();
    const outro = criarEstadoOAuthInstagram("PESSOAL", cookiesSessao, agora);
    expect(lerEstadoOAuthInstagram(outro.state, cookie, cookiesSessao, agora)).toBeNull();
    expect(lerEstadoOAuthInstagram(state, `x${cookie}`, cookiesSessao, agora)).toBeNull();
  });

  it("troca o código no endpoint da Meta e devolve o perfil com credencial cifrada", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({ data: [{ access_token: "curto-dummy", user_id: idDoApp, permissions: perm }] }));
    fetchMeta.mockResolvedValueOnce(Response.json({ access_token: "longo-dummy", token_type: "bearer", expires_in: 5184000 }));
    fetchMeta.mockResolvedValueOnce(Response.json({ data: [{ user_id: contaId, id: idDoApp, username: "blackbarberrds", account_type: "BUSINESS" }] }));
    const perfil = await trocarCodigoInstagram("codigo-dummy", agora);
    expect(perfil).toMatchObject({ igId: contaId, username: "blackbarberrds", expiraEm: new Date("2027-01-25T16:45:00Z") });
    expect(JSON.stringify(perfil)).not.toContain("longo-dummy");
    const { u, init } = requisicao();
    expect(u.href).toBe("https://api.instagram.com/oauth/access_token");
    expect(init?.method).toBe("POST");
    expect((init?.body as FormData).get("code")).toBe("codigo-dummy");
    expect(requisicao(1).u.searchParams.get("grant_type")).toBe("ig_exchange_token");
    expect(requisicao(2).u.pathname).toBe("/v27.0/me");
  });

  it("interrompe a troca quando o titular recusa Insights", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({ access_token: "curto-dummy", permissions: ["instagram_business_basic"] }));
    await expect(trocarCodigoInstagram("codigo-dummy", agora)).rejects.toMatchObject({ codigo: "permissao" });
    expect(fetchMeta).toHaveBeenCalledTimes(1);
  });

  it("renova credencial da mesma conta e usa o prazo devolvido pela Meta", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({ access_token: "renovado-dummy", token_type: "bearer", expires_in: 5184000 }));
    const renovado = await renovarTokenInstagram(conta(), agora);
    expect(renovado.expiraEm).toEqual(new Date("2027-01-25T16:45:00Z"));
    expect(renovado.tokenCifrado).not.toContain("renovado-dummy");
    const { u } = requisicao();
    expect(u.origin + u.pathname).toBe("https://graph.instagram.com/refresh_access_token");
    expect(u.searchParams.get("grant_type")).toBe("ig_refresh_token");
    expect(u.searchParams.get("access_token")).toBe(token);
  });
});

describe("Reels do Instagram", () => {
  it("normaliza o link de compartilhamento sem cookies ou parâmetros no placar", () => {
    expect(normalizarUrlReelInstagram("https://instagram.com/reels/DQm_x3-Q_ab?igsh=dummy#compartilhar")).toEqual({
      shortcode: "DQm_x3-Q_ab", permalink: "https://www.instagram.com/reel/DQm_x3-Q_ab/",
    });
    expect(normalizarUrlReelInstagram("https://instagram.com.evil.example/reel/DQm_x3-Q_ab/")).toBeNull();
    expect(normalizarUrlReelInstagram("https://www.instagram.com:1234/reel/DQm_x3-Q_ab/")).toBeNull();
    expect(normalizarUrlReelInstagram("https://www.instagram.com/p/DQm_x3-Q_ab/")).toBeNull();
  });

  it("encontra o Reel por shortcode na segunda página da conta publicadora", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({
      data: [reel(outroId)],
      paging: { cursors: { after: "cursor-2" }, next: "https://graph.instagram.com/v27.0/17841465408350888/media?after=cursor-2" },
    }));
    fetchMeta.mockResolvedValueOnce(Response.json({ data: [reel()] }));
    await expect(buscarReelInstagram(conta(), "https://instagram.com/reel/DQm_x3-Q_ab/?igsh=abcd")).resolves.toEqual({
      id: midiaId, shortcode: "DQm_x3-Q_ab", permalink: "https://www.instagram.com/reel/DQm_x3-Q_ab/",
      publicadoEm: new Date("2026-11-26T14:30:00Z"),
    });
    const { u, init } = requisicao(1);
    expect(u.origin + u.pathname).toBe(`https://graph.instagram.com/v27.0/${contaId}/media`);
    expect(u.searchParams.get("after")).toBe("cursor-2");
    expect(u.searchParams.get("access_token")).toBeNull();
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${token}`);
  });

  it("reconhece URL de feed do mesmo vídeo quando a Meta confirma que é Reel", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({
      data: [{ ...reel(), permalink: "https://www.instagram.com/p/DQm_x3-Q_ab/", is_shared_to_feed: true }],
    }));
    await expect(buscarReelInstagram(conta(), "https://instagram.com/reel/DQm_x3-Q_ab/")).resolves.toMatchObject({
      permalink: "https://www.instagram.com/reel/DQm_x3-Q_ab/",
    });
  });

  it("recusa paginação sem cursor seguro mesmo que o upstream traga outro domínio", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({ data: [], paging: { next: "https://outro.example/token-dummy" } }));
    await expect(buscarReelInstagram(conta(), "https://instagram.com/reel/DQm_x3-Q_ab")).rejects.toMatchObject({ codigo: "resposta" });
    expect(fetchMeta).toHaveBeenCalledTimes(1);
  });

  it("para após seis páginas e indica que a busca foi incompleta", async () => {
    for (let i = 1; i <= 6; i++) {
      const after = `cursor-${i}`;
      fetchMeta.mockResolvedValueOnce(Response.json({
        data: [], paging: { cursors: { after }, next: `https://graph.instagram.com/v27.0/${contaId}/media?after=${after}` },
      }));
    }
    await expect(buscarReelInstagram(conta(), "https://instagram.com/reel/DQm_x3-Q_ab")).rejects.toMatchObject({ codigo: "limite" });
    expect(fetchMeta).toHaveBeenCalledTimes(6);
  });
});

describe("Insights do Instagram", () => {
  it("distingue zero de ausência e ignora o total pago ou do Facebook", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json(reel()));
    fetchMeta.mockResolvedValueOnce(Response.json({ data: [
      { name: "views", period: "lifetime", values: [{ value: 240 }] },
      { name: "likes", period: "lifetime", values: [{ value: 23 }] },
      { name: "comments", period: "lifetime", values: [{ value: 0 }] },
      { name: "shares", period: "lifetime", values: [] },
      { name: "reach", period: "lifetime", total_value: { value: 84 } },
      { name: "saved", period: "lifetime", values: [{ value: 9 }] },
      { name: "ig_reels_avg_watch_time", period: "lifetime", values: [{ value: 2300 }] },
      { name: "total_views", period: "lifetime", values: [{ value: 2000 }] },
    ] }));
    await expect(coletarInsightsInstagram(conta(), midiaId)).resolves.toEqual({
      views: 240, likes: 23, comments: 0, shares: null, saved: 9, reach: 84, tempoMedioMs: 2300,
    });
    const { u } = requisicao(1);
    expect(u.pathname).toBe(`/v27.0/${midiaId}/insights`);
    const metricas = u.searchParams.get("metric")!.split(",");
    expect(metricas).not.toContain("total_views");
    expect(metricas).not.toContain("facebook_views");
  });

  it("não coleta métricas de um Reel publicado por outra conta", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json(reel(outroId)));
    await expect(coletarInsightsInstagram(conta(), midiaId)).rejects.toMatchObject({ codigo: "midia" });
    expect(fetchMeta).toHaveBeenCalledTimes(1);
  });

  it("não envia token cifrado de uma conta através de outra", async () => {
    await expect(coletarInsightsInstagram({ ...conta(), igId: outroId }, midiaId)).rejects.toMatchObject({ codigo: "permissao" });
    expect(fetchMeta).not.toHaveBeenCalled();
  });

  it("preserva views quando um indicador auxiliar não é aceito pela versão da Meta", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json(reel()));
    fetchMeta.mockResolvedValueOnce(Response.json({ error: { code: 100, message: "metric inválida" } }, { status: 400 }));
    fetchMeta.mockResolvedValueOnce(Response.json({ data: [{ name: "views", period: "lifetime", values: [{ value: 4 }] }] }));
    await expect(coletarInsightsInstagram(conta(), midiaId)).resolves.toMatchObject({ views: 4, shares: null, tempoMedioMs: null });
    expect(requisicao(2).u.searchParams.get("metric")).toBe("views");
  });
});

describe("meta do perfil da Black", () => {
  const desde = new Date("2026-10-27T03:00:00Z");
  const ate = new Date("2026-11-26T03:00:00Z");

  it("consulta as views da conta sem incluir o dia em andamento", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({
      data: [{ name: "views", period: "day", total_value: { value: 4123 } }],
    }));
    await expect(coletarViewsDaContaInstagram(conta(), desde, ate)).resolves.toBe(4123);
    const { u } = requisicao();
    expect(u.pathname).toBe(`/v27.0/${contaId}/insights`);
    expect(u.searchParams.get("metric_type")).toBe("total_value");
    expect(u.searchParams.get("since")).toBe("1793070000");
    expect(u.searchParams.get("until")).toBe("1795661999");
  });

  it("não converte resposta vazia em zero views", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({ data: [] }));
    await expect(coletarViewsDaContaInstagram(conta(), desde, ate)).resolves.toBeNull();
  });
});

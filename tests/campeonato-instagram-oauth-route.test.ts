import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as iniciar } from "@/app/api/campeonato/instagram/conectar/route";
import { GET as callback } from "@/app/api/campeonato/instagram/retorno/route";
import { COOKIE_SESSAO } from "@/lib/auth/token";
import { proibido } from "@/lib/erros";
import { COOKIE_OAUTH_INSTAGRAM_CAMPEONATO } from "@/lib/campeonato/instagram/oauth";

const { exigirSessao, exigirDestinoInstagram, vincularContaInstagram } = vi.hoisted(() => ({
  exigirSessao: vi.fn(),
  exigirDestinoInstagram: vi.fn(),
  vincularContaInstagram: vi.fn(),
}));
vi.mock("@/lib/auth/sessao", () => ({ exigirSessao }));
vi.mock("@/lib/campeonato/instagram-store", () => ({ exigirDestinoInstagram, vincularContaInstagram }));

const origem = "https://painel.example.com";
const contaDeEquipe = {
  usuarioId: "usuario-1", papel: "BARBEIRO", nome: "Teste", barbeiroId: "barbeiro-1",
  clienteId: null, sessaoVersao: 0,
};
const fetchMeta = vi.fn<typeof fetch>();

function requisicao(path: string, cookieOAuth?: string, sessao = "sessao-assinada-dummy", fetchSite = "same-origin") {
  const cookies = [`${COOKIE_SESSAO}=${sessao}`, ...(cookieOAuth ? [`${COOKIE_OAUTH_INSTAGRAM_CAMPEONATO}=${cookieOAuth}`] : [])];
  return new NextRequest(`${origem}/api/campeonato/instagram/${path}`, {
    headers: { cookie: cookies.join("; "), "sec-fetch-site": fetchSite },
  });
}

async function autorizacao() {
  const response = await iniciar(requisicao("conectar"));
  const location = new URL(response.headers.get("location")!);
  const cookie = response.cookies.get(COOKIE_OAUTH_INSTAGRAM_CAMPEONATO);
  return { response, state: location.searchParams.get("state"), cookie: cookie?.value };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("APP_URL", origem);
  vi.stubEnv("PAINEL_URL", origem);
  vi.stubEnv("CAMPEONATO_HABILITADO", "true");
  vi.stubEnv("CAMPEONATO_INSTAGRAM_APP_ID", "4544564289059841");
  vi.stubEnv("CAMPEONATO_INSTAGRAM_APP_SECRET", "oauth-segredo-app-dummy");
  vi.stubEnv("CAMPEONATO_INSTAGRAM_REDIRECT_URI", `${origem}/api/campeonato/instagram/retorno`);
  vi.stubEnv("CAMPEONATO_INSTAGRAM_GRAPH_VERSION", "v27.0");
  vi.stubEnv("CAMPEONATO_INSTAGRAM_TOKEN_KEY", Buffer.alloc(32, 178).toString("base64url"));
  vi.stubGlobal("fetch", fetchMeta);
  exigirSessao.mockResolvedValue(contaDeEquipe);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("rotas privadas do consentimento do Campeonato", () => {
  it("reserva o perfil da Black ao dono e permanece fechada quando a aba está desligada", async () => {
    expect((await iniciar(requisicao("conectar?destino=BLACK"))).status).toBe(403);
    vi.stubEnv("CAMPEONATO_HABILITADO", "false");
    expect((await iniciar(requisicao("conectar"))).status).toBe(404);
    expect((await callback(requisicao("retorno"))).status).toBe(404);
    expect(fetchMeta).not.toHaveBeenCalled();
  });

  it("não inicia login por indicação de um site externo", async () => {
    const response = await iniciar(requisicao("conectar", undefined, undefined, "cross-site"));
    expect(response.status).toBe(403);
    expect(response.headers.get("location")).toBeNull();
  });

  it("não inicia login nem troca o código para quem perdeu acesso ao campeonato", async () => {
    exigirDestinoInstagram.mockRejectedValueOnce(proibido());
    expect((await iniciar(requisicao("conectar"))).status).toBe(403);
    const { state, cookie } = await autorizacao();
    exigirDestinoInstagram.mockRejectedValueOnce(proibido());
    const response = await callback(requisicao(`retorno?state=${state}&code=code-dummy`, cookie, undefined, "cross-site"));
    expect(response.headers.get("location")).toBe(`${origem}/campeonato?instagram=falha`);
    expect(fetchMeta).not.toHaveBeenCalled();
  });

  it("rejeita o callback quando a sessão foi trocada durante o consentimento", async () => {
    const { state, cookie } = await autorizacao();
    const response = await callback(requisicao(`retorno?state=${state}&code=code-dummy`, cookie, "sessao-trocada", "cross-site"));
    expect(response.headers.get("location")).toBe(`${origem}/campeonato?instagram=falha`);
    expect(fetchMeta).not.toHaveBeenCalled();
    expect(vincularContaInstagram).not.toHaveBeenCalled();
  });

  it("limpa o nonce após a vinculação e não repassa o código ou segredo à tela", async () => {
    const permissao = "instagram_business_basic,instagram_business_manage_insights";
    fetchMeta.mockResolvedValueOnce(Response.json({ data: [{ access_token: "curto-falso", permissions: permissao }] }));
    fetchMeta.mockResolvedValueOnce(Response.json({ access_token: "longo-falso", token_type: "bearer", expires_in: 5184000 }));
    fetchMeta.mockResolvedValueOnce(Response.json({ user_id: "17841465408350888", username: "barbeiro_de_teste", account_type: "MEDIA_CREATOR" }));
    const { response, state, cookie } = await autorizacao();
    expect(response.cookies.get(COOKIE_OAUTH_INSTAGRAM_CAMPEONATO)).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });

    const ultimo = await callback(requisicao(`retorno?state=${state}&code=code-dummy`, cookie, undefined, "cross-site"));
    expect(ultimo.headers.get("location")).toBe(`${origem}/campeonato?instagram=conectado`);
    expect(ultimo.headers.get("referrer-policy")).toBe("no-referrer");
    expect(ultimo.cookies.get(COOKIE_OAUTH_INSTAGRAM_CAMPEONATO)).toMatchObject({ value: "", maxAge: 0 });
    expect(vincularContaInstagram).toHaveBeenCalledWith(contaDeEquipe, {
      destino: "PESSOAL", username: "barbeiro_de_teste", igId: "17841465408350888",
      tokenCifrado: expect.not.stringContaining("longo-falso"), expiraEm: expect.any(Date),
    });

    const repetido = await callback(requisicao(`retorno?state=${state}&code=code-dummy`, undefined, undefined, "cross-site"));
    expect(repetido.headers.get("location")).toBe(`${origem}/campeonato?instagram=falha`);
    expect(fetchMeta).toHaveBeenCalledTimes(3);
  });
});

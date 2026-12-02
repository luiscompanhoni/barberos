import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  sessao: vi.fn(), abertura: vi.fn(), aceitar: vi.fn(), rota: vi.fn(), parar: vi.fn(), limite: vi.fn(),
}));
vi.mock("@/lib/auth/sessao", () => ({ sessaoAtual: m.sessao }));
vi.mock("@/lib/limite", () => ({ limitar: m.limite }));
vi.mock("@/lib/stories/servico", () => ({
  aceitarStories: m.aceitar, pararStories: m.parar, registrarAberturaStories: m.abertura, registrarRotaStories: m.rota,
  RECUSA_STORIES: "recusado", PRAZO_STORIES_SEGUNDOS: 2592000,
}));

import { POST } from "@/app/api/stories/jornada/route";
import { COOKIE_STORIES } from "@/lib/stories/rotas";

const origem = "https://black.exemplo.test";
const visita = "fbb8607c-2b89-42bb-b8ed-311f492d9e04";
const eventoRota = { evento: "rota", rota: "agenda", standalone: true };
const chamar = (body: object, extra: Record<string, string> = {}) => POST(new NextRequest(`${origem}/api/stories/jornada`, {
  method: "POST", headers: { origin: origem, "content-type": "application/json", ...extra }, body: JSON.stringify(body),
}));

beforeEach(() => {
  vi.stubEnv("SITE_URL", origem);
  vi.stubEnv("PAINEL_URL", origem);
  vi.resetAllMocks();
  m.sessao.mockResolvedValue(null);
  m.rota.mockResolvedValue(true);
});

describe("POST jornada dos Stories", () => {
  it("registra uma abertura sem acessar sessão ou instalar cookie", async () => {
    const r = await chamar({ evento: "abertura", visita });
    expect(r.status).toBe(204);
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(m.abertura).toHaveBeenCalledWith(visita);
    expect(m.sessao).not.toHaveBeenCalled();
  });

  it("só grava o cookie de acompanhamento depois de escolha explícita", async () => {
    m.aceitar.mockResolvedValue(120);
    const r = await chamar({ evento: "continuar", visita });
    expect(r.status).toBe(204);
    expect(r.headers.get("set-cookie")).toEqual(expect.stringContaining(`${COOKIE_STORIES}=${visita}`));
    expect(r.headers.get("set-cookie")).toMatch(/Max-Age=120/);
    expect(r.headers.get("set-cookie")).toMatch(/Secure; HttpOnly; SameSite=lax/);
  });

  it("tira a identidade da sessão e mantém vínculo no app aberto sem o cookie", async () => {
    m.sessao.mockResolvedValue({ papel: "CLIENTE", clienteId: "cliente-da-sessao" });
    const r = await chamar(eventoRota);
    expect(await r.json()).toEqual({ acompanhando: true });
    expect(m.rota).toHaveBeenCalledWith({ visita: null, clienteId: "cliente-da-sessao", rota: "agenda", standalone: true });
  });

  it("impede abrir a trilha de um funcionário e honra recusa local", async () => {
    m.sessao.mockResolvedValue({ papel: "DONO", clienteId: null });
    expect(await (await chamar(eventoRota)).json()).toEqual({ acompanhando: false });
    expect(await (await chamar(eventoRota, { cookie: `${COOKIE_STORIES}=recusado` })).json()).toEqual({ acompanhando: false });
    expect(m.sessao).toHaveBeenCalledTimes(1);
    expect(m.rota).not.toHaveBeenCalled();
  });

  it("encerra a trilha e registra só a preferência no navegador", async () => {
    m.sessao.mockResolvedValue({ papel: "CLIENTE", clienteId: "cliente-da-sessao" });
    const r = await chamar({ evento: "parar" }, { cookie: `${COOKIE_STORIES}=${visita}` });
    expect(r.status).toBe(204);
    expect(m.parar).toHaveBeenCalledWith(visita, "cliente-da-sessao");
    expect(r.headers.get("set-cookie")).toEqual(expect.stringContaining(`${COOKIE_STORIES}=recusado`));
  });

  it("rejeita cross-site, caminhos não permitidos, UUID malformado e campos extras", async () => {
    expect((await chamar(eventoRota, { origin: "https://outro.exemplo.test" })).status).toBe(403);
    expect((await chamar({ ...eventoRota, rota: "/c/perfil?q=cpf" })).status).toBe(400);
    expect((await chamar({ ...eventoRota, clienteId: "conhecido" })).status).toBe(400);
    expect((await chamar({ evento: "abertura", visita: "slug" })).status).toBe(400);
    expect(m.rota).not.toHaveBeenCalled();
    expect(m.abertura).not.toHaveBeenCalled();
  });
});

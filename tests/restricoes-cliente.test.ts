import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  token: vi.fn(), usuario: vi.fn(), cliente: vi.fn(), contar: vi.fn(), config: vi.fn(),
  ultima: vi.fn(), gravar: vi.fn(), trava: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({}), headers: async () => new Headers() }));
vi.mock("@/lib/auth/token", () => ({ tokenDoCookie: () => "teste", lerToken: m.token }));
vi.mock("@/lib/db", () => {
  const tx = {
    usuario: { findUnique: m.usuario }, cliente: { findUnique: m.cliente }, agendamento: { count: m.contar },
    configuracao: { findUnique: m.config }, auditoria: { findFirst: m.ultima, create: m.gravar }, $executeRaw: m.trava,
  };
  return { db: { ...tx, $transaction: (fn: (c: typeof tx) => unknown) => fn(tx) } };
});

import { GET, POST } from "@/app/api/clientes/gestao/[id]/restricoes/route";
import { checarFaltas } from "@/lib/agenda/restricoes-cliente";

const cfg = { limiteFaltas: 2, janelaFaltasDias: 60, maxAgendamentosCliente: 3 };
const agora = Date.parse("2026-12-15T15:00:00Z");
const dia = 86_400_000;
const ctx = { params: Promise.resolve({ id: "c1" }) };
const url = "http://localhost/api/clientes/gestao/c1/restricoes";
const consultar = () => GET(new Request(url), ctx);
const liberar = (body = {}, origin = "http://localhost") => POST(new Request(url, {
  method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
}), ctx);

let faltas: number[];
let futuros: number;
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers().setSystemTime(agora);
  vi.stubEnv("PAINEL_URL", "http://localhost");
  m.token.mockResolvedValue({ usuarioId: "u1" });
  m.usuario.mockResolvedValue({ ativo: true, papel: "RECEPCAO", id: "u1" });
  m.cliente.mockResolvedValue({ id: "c1", excluidoEm: null });
  m.config.mockResolvedValue(cfg);
  m.ultima.mockResolvedValue(null);
  m.gravar.mockImplementation(async () => m.ultima.mockResolvedValue({ criadoEm: new Date() }));
  futuros = 0;
  faltas = [agora - dia, agora - 2 * dia];
  m.contar.mockImplementation(async ({ where }) => {
    expect(where).toMatchObject({ clienteId: "c1", adicionalDeId: null });
    if (where.status === "FALTOU") return faltas.filter(t => t > +where.inicio.gt).length;
    expect(where).toMatchObject({ status: { in: ["MARCADO", "CONFIRMADO"] }, fim: { gt: new Date() } });
    return futuros;
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it("sem liberação aplica a janela estrita e mantém o erro do autoatendimento", async () => {
  await expect(checarFaltas("c1", cfg)).rejects.toMatchObject({ codigo: "limite_faltas", status: 422 });
  faltas[0] = agora - 60 * dia;
  await expect(checarFaltas("c1", cfg)).resolves.toBeUndefined();
  expect(m.ultima).toHaveBeenCalledWith(expect.objectContaining({
    where: { entidade: "cliente", entidadeId: "c1", acao: "liberar_acesso_total" }, orderBy: { criadoEm: "desc" },
  }));
});

it("não amplia a janela se a liberação é antiga", async () => {
  m.ultima.mockResolvedValue({ criadoEm: new Date(agora - 100 * dia) });
  faltas[0] = agora - 61 * dia;
  await expect(checarFaltas("c1", cfg)).resolves.toBeUndefined();
});

it("limite zero desliga a consulta de faltas", async () => {
  await checarFaltas("c1", { ...cfg, limiteFaltas: 0 });
  expect(m.ultima).not.toHaveBeenCalled();
  expect(m.contar).not.toHaveBeenCalled();
});

it("libera só faltas, audita uma vez e volta a restringir após duas novas faltas", async () => {
  futuros = 3;
  const r = await consultar();
  expect(r.headers.get("cache-control")).toBe("private, no-store");
  expect((await r.json()).map((x: { tipo: string }) => x.tipo)).toEqual(["limite_cliente", "limite_faltas"]);
  const resposta = await liberar({ motivo: "  Acordo  " });
  expect(await resposta.json()).toEqual([expect.objectContaining({ tipo: "limite_cliente" })]);
  expect(m.gravar).toHaveBeenCalledWith({ data: expect.objectContaining({
    usuarioId: "u1", entidade: "cliente", entidadeId: "c1", acao: "liberar_acesso_total", dados: { motivo: "Acordo" },
  }) });
  vi.setSystemTime(agora + 3 * dia);
  faltas.push(agora, agora + dia);
  expect((await liberar()).status).toBe(409);
  expect(m.gravar).toHaveBeenCalledTimes(1);
  await expect(checarFaltas("c1", cfg)).resolves.toBeUndefined();
  faltas.push(agora + 2 * dia);
  await expect(checarFaltas("c1", cfg)).rejects.toMatchObject({ codigo: "limite_faltas" });
  expect((await liberar()).status).toBe(200);
});

it.each(["CLIENTE", "BARBEIRO", "LIDER"])("nega GET e POST ao papel %s", async papel => {
  m.usuario.mockResolvedValue({ ativo: true, papel, cliente: { id: "c1" } });
  expect((await consultar()).status).toBe(403);
  expect((await liberar()).status).toBe(403);
  expect(m.cliente).not.toHaveBeenCalled();
  expect(m.gravar).not.toHaveBeenCalled();
});

it("recusa origem externa, motivo excessivo e autor injetado", async () => {
  expect((await liberar({}, "https://externo.invalid")).status).toBe(403);
  expect((await liberar({ motivo: "x".repeat(501) })).status).toBe(400);
  expect((await liberar({ usuarioId: "u2" })).status).toBe(400);
  expect(m.gravar).not.toHaveBeenCalled();
});

it("não consulta nem libera faltas de cadastro excluído", async () => {
  m.cliente.mockResolvedValue({ excluidoEm: new Date() });
  expect((await consultar()).status).toBe(404);
  expect((await liberar()).status).toBe(404);
  expect(m.contar).not.toHaveBeenCalled();
  expect(m.gravar).not.toHaveBeenCalled();
});

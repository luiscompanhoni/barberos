import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
const situacao = vi.hoisted(() => vi.fn());
vi.mock("@/lib/assinaturas/servico", () => ({ situacaoDoCliente: situacao }));
vi.mock("@/lib/assinaturas/agenda", () => ({ precificar: vi.fn() }));
vi.mock("@/lib/agenda/carregar", () => ({ servicoDoBarbeiro: vi.fn() }));
import { exigirCoberturaNoInicio } from "@/lib/agenda/cobertura-equipe";

const tx = {} as Prisma.TransactionClient;
const agora = Date.parse("2026-12-14T14:00:00Z");
const ag = { assinaturaId: "assinatura-teste", clienteId: "cliente-teste", status: "MARCADO" as const, inicio: new Date(agora) };
const conferir = (a: Parameters<typeof exigirCoberturaNoInicio>[1] = ag) => exigirCoberturaNoInicio(tx, a, "America/Sao_Paulo", agora);
beforeEach(() => {
  vi.resetAllMocks();
  situacao.mockResolvedValue({ valida: true, assinatura: { id: ag.assinaturaId, encerraEm: null } });
});
describe("cobertura da reserva antes do atendimento", () => {
  it("libera cobertura vigente", async () => { await expect(conferir()).resolves.toBeUndefined(); });
  it("recusa reserva gratuita quando a cobertura venceu", async () => {
    situacao.mockResolvedValue({ valida: false, assinatura: { id: ag.assinaturaId } });
    await expect(conferir()).rejects.toMatchObject({ codigo: "cobertura_alterada" });
  });
  it("não usa outra assinatura para liberar a reserva antiga", async () => {
    situacao.mockResolvedValue({ valida: true, assinatura: { id: "outra" } });
    await expect(conferir()).rejects.toMatchObject({ codigo: "cobertura_alterada" });
  });
  it("preserva atendimento em curso, histórico, e serviço avulso", async () => {
    await conferir({ ...ag, status: "EM_ATENDIMENTO" });
    await conferir({ ...ag, status: "CONCLUIDO" });
    await conferir({ ...ag, inicio: new Date(agora - 86_400_000) });
    await conferir({ ...ag, assinaturaId: null });
    expect(situacao).not.toHaveBeenCalled();
  });
});

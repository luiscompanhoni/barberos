import { describe, expect, it } from "vitest";
import { etapaDaDivulgacao, origemDaDivulgacao, roletaPermiteDivulgacao } from "@/lib/jogos/divulgacao-regras";

describe("roleta de divulgação", () => {
  it("reconhece somente os dois endereços da campanha", () => {
    expect(origemDaDivulgacao("estacao-alto-vale")).toBe("RADIO");
    expect(origemDaDivulgacao("instagram-black")).toBe("BLACK");
    expect(origemDaDivulgacao("outra-origem")).toBeNull();
  });

  it("aceita as mesmas fatias dos frios quando há prêmio em todo giro", () => {
    const brinde = { tipo: "BRINDE", chanceBps: 10000, estoque: null, limiteMensal: null } as const;
    expect(roletaPermiteDivulgacao([brinde])).toBe(true);
    expect(roletaPermiteDivulgacao([{ ...brinde, estoque: 2 }])).toBe(false);
    expect(roletaPermiteDivulgacao([brinde, { ...brinde, tipo: "NADA", chanceBps: 1 }])).toBe(false);
    expect(roletaPermiteDivulgacao([brinde, { ...brinde, tipo: "NADA", chanceBps: 0 }])).toBe(true);
  });

  it("distingue falta, comparecimento e resgate efetivo", () => {
    const base = { jogou: true, ganhou: true, status: null, resgatou: false };
    expect(etapaDaDivulgacao(base)).toBe("Ganhou e ainda não marcou");
    expect(etapaDaDivulgacao({ ...base, status: "FALTOU" })).toBe("Faltou ao atendimento");
    expect(etapaDaDivulgacao({ ...base, status: "CHEGOU" })).toBe("Compareceu");
    expect(etapaDaDivulgacao({ ...base, status: "CONCLUIDO", resgatou: true })).toBe("Resgatou o prêmio");
  });
});

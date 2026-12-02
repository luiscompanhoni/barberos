import { describe, expect, it } from "vitest";
import { tarifaDeNatal, vagasDeNatal } from "@/lib/agenda/natal-2026";
import { instanteLocal } from "@/lib/agenda/tempo";

const fuso = "America/Sao_Paulo";
const estado = { barbeiroId: "ygor", servicoId: "corte", vagasUsadas: 4 };
const consultar = (data: string, minuto = 540, barbeiroId = "ygor", servicoId = "corte") =>
  tarifaDeNatal(estado, { barbeiroId, servicoId, inicio: instanteLocal(data, minuto, fuso), fuso });

describe("Agenda de Natal 2026", () => {
  it("limita o preço especial a dezembro, ao corte e à cadeira escolhida", () => {
    expect(consultar("2026-11-30", 17 * 60)).toBeNull();
    expect(consultar("2027-01-01", 17 * 60)).toBeNull();
    expect(consultar("2026-12-24", 540, "outra-cadeira")).toBeNull();
    expect(consultar("2026-12-24", 540, "ygor", "barba")).toBeNull();
  });
  it("inicia às 17h na escala normal e vale o dia todo em 23, 24 e 28", () => {
    expect(consultar("2026-12-17", 16 * 60 + 59)).toBeNull();
    expect(consultar("2026-12-17", 17 * 60)).toEqual({ avulso: 7500, adicionalPlano: 1500, aceitaPlano: true });
    for (const data of ["2026-12-23", "2026-12-24"]) {
      expect(consultar(data)).toEqual({ avulso: 8000, adicionalPlano: 2500, aceitaPlano: true });
    }
    expect(consultar("2026-12-28")).toEqual({ avulso: 7500, adicionalPlano: 1500, aceitaPlano: true });
  });
  it("só restringe a quinta vaga do plano nos dias 23 e 24", () => {
    expect(vagasDeNatal("2026-12-23")).toBe(5);
    expect(vagasDeNatal("2026-12-24")).toBe(5);
    expect(vagasDeNatal("2026-12-28")).toBeNull();
    const cheio = { ...estado, vagasUsadas: 5 };
    for (const data of ["2026-12-23", "2026-12-24", "2026-12-28"]) {
      expect(tarifaDeNatal(cheio, { barbeiroId: "ygor", servicoId: "corte", inicio: instanteLocal(data, 540, fuso), fuso })?.aceitaPlano)
        .toBe(data === "2026-12-28");
    }
  });
});

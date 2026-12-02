import { describe, expect, it } from "vitest";
import { chaveChecklistDezembro, dentroDoChecklistDezembro, retornoChecklistSchema, textoChecklistDezembro } from "@/lib/checklist/dezembro-regras";

describe("checklist da equipe em dezembro", () => {
  it("limita o envio a uma lista por pessoa e por dia e exclui o Natal", () => {
    expect(dentroDoChecklistDezembro("2026-11-30")).toBe(false);
    expect(dentroDoChecklistDezembro("2026-12-01")).toBe(true);
    expect(dentroDoChecklistDezembro("2026-12-25")).toBe(false);
    expect(dentroDoChecklistDezembro("2027-01-01")).toBe(false);
    expect(chaveChecklistDezembro("pessoa-1", "2026-12-01")).toBe("dezembro-2026:pessoa-1:2026-12-01");
  });

  it("registra impedimento e extrai um lembrete com o link pessoal", () => {
    expect(retornoChecklistSchema.safeParse({ situacao: "AJUDA", nota: " " }).success).toBe(false);
    expect(retornoChecklistSchema.parse({ situacao: "AJUDA", nota: " Faltou horário de gravação. " }))
      .toEqual({ situacao: "AJUDA", nota: "Faltou horário de gravação." });
    const lembrete = textoChecklistDezembro({ nome: "Pessoa Teste", titulos: ["Conferir agenda"], link: "https://exemplo.test/t/t" });
    expect(lembrete).toContain("Conferir agenda");
    expect(lembrete).toContain("https://exemplo.test/t/t");
    expect(lembrete).toContain("pedir ajuda");
  });
});

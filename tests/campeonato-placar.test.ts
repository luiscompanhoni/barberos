import { describe, expect, it } from "vitest";
import { apurarPlacar, selecionarMedicao, somentePosicoes, type ReelParaApuracao } from "@/lib/campeonato/placar";

const pessoas = ["Tainan", "Otávio", "Jaison", "Faule", "Ygor", "Leonel"].map((nome, i) => ({
  id: String(i), nome, dupla: Math.floor(i / 2) + 1,
}));
const instante = (dia: number, minutos = 0) => new Date(Date.UTC(2027, 0, dia, 0, minutos));
const medida = (views: number, dia: number, minutos = 0, shares: number | null = null) => ({ views, shares, observadoEm: instante(dia, minutos) });
const reel = (participanteId: string, views: number, compartilhado = false, shares: number | null = 0): ReelParaApuracao => ({
  participanteId, compartilhado, publicadoEm: instante(1), medicao: medida(views, 7, 23 * 60 + 45, shares),
});

describe("placar do campeonato", () => {
  it("conta Collab uma única vez, mesmo com views ímpares", () => {
    const p = apurarPlacar(pessoas, [reel("0", 23, true), reel("0", 10)], 5);
    expect(p.duplas[0]).toMatchObject({ views: 33, posicao: 1 });
    expect(p.individual.slice(0, 2).map(({ views }) => views)).toEqual([21.5, 11.5]);
    expect(p.classificados).toBe(2);
    expect(p.vencedores).toEqual([]);
  });
  it("desempata por compartilhamentos só quando todas as duplas empatadas podem ser comparadas", () => {
    const base = [reel("0", 100, true, 3), reel("2", 100, true, 7), reel("4", 70, true, 1)];
    expect(apurarPlacar(pessoas, base, 20).vencedores).toEqual([2]);
    expect(apurarPlacar(pessoas, [reel("0", 100, true, null), ...base.slice(1)], 20).vencedores).toEqual([1, 2]);
  });
  it("bloqueia a premiação enquanto houver Reel elegível aguardando conferência", () => {
    const base = [reel("0", 100, true), reel("2", 80, true), reel("4", 75, true)];
    const p = apurarPlacar(pessoas, [...base, { ...reel("2", 50), medicao: null }], 20);
    expect(p.classificados).toBe(6);
    expect(p.vencedores).toEqual([]);
    expect(p.pendentes).toBe(1);
  });
  it("não publica views, metas individuais nem identificadores quando gera o boletim", () => {
    const p = apurarPlacar(pessoas, [reel("0", 100, true)], 20);
    expect(somentePosicoes(p)).toEqual({
      classificados: 2,
      individual: pessoas.map(({ nome }, i) => ({ nome, posicao: i < 2 ? 1 : 3 })),
      duplas: [{ nome: "Tainan e Otávio", posicao: 1 }, { nome: "Jaison e Faule", posicao: 2 }, { nome: "Ygor e Leonel", posicao: 2 }],
    });
  });
  it("usa uma leitura até o corte, exigindo uma leitura próxima ao completar sete dias", () => {
    const final = medida(210, 7, 23 * 60 + 45);
    const antigo = medida(90, 5);
    expect(selecionarMedicao(instante(1), [antigo, final, medida(300, 8, 5)], instante(9))).toBe(final);
    expect(selecionarMedicao(instante(1), [antigo], instante(9))).toBeNull();
    expect(selecionarMedicao(instante(1), [antigo, final], instante(6))).toBe(antigo);
  });
});

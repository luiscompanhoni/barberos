import { expect, it } from "vitest";
import { divisaoDaRoda, setoresDaRoda } from "@/lib/jogos/geometria-roleta";
import type { FatiaRoleta } from "@/lib/jogos/tipos";

const fatia = { id: "p", rotulo: "Teste", cor: "#ad8651", icone: "presente", tipo: "BRINDE", raridade: "COMUM" } as const;

it("desenha o prêmio de 1 em 10 mil como uma fatia proporcional de 0,036 grau", () => {
  const fatias: FatiaRoleta[] = [4999, 1, 5000].map(peso => ({ ...fatia, peso }));
  const setores = setoresDaRoda(fatias);
  expect(setores[1].fim - setores[1].inicio).toBeCloseTo(0.036, 9);
  expect(setores[2].fim).toBe(360);
  const bordas = setores.slice(1).map(s => 360 - s.inicio).reverse();
  expect(divisaoDaRoda(bordas, 179)).toBe(0);
  expect(divisaoDaRoda(bordas, 180.018)).toBe(1);
  expect(divisaoDaRoda(bordas, 180.05)).toBe(2);
  expect(divisaoDaRoda(bordas, 360)).toBe(3);
});

it("preserva a geometria uniforme de outras roletas sem pesos de exibição", () => {
  expect(setoresDaRoda([fatia, fatia])).toEqual([{ inicio: 0, fim: 180 }, { inicio: 180, fim: 360 }]);
});

it("desenha quatro fatias iguais sem alterar os pesos do sorteio", () => {
  const pesos = [19998, 10, 69993, 9999];
  const fatias = pesos.map(peso => ({ ...fatia, peso }));
  expect(setoresDaRoda(fatias, true)).toEqual([
    { inicio: 0, fim: 90 }, { inicio: 90, fim: 180 },
    { inicio: 180, fim: 270 }, { inicio: 270, fim: 360 },
  ]);
  expect(fatias.map(f => f.peso)).toEqual(pesos);
});

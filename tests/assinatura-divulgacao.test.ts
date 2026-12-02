import { expect, it } from "vitest";
import type { JogoPremio } from "@prisma/client";
import { incluirAssinaturaDivulgacao, PREMIO_ASSINATURA_DIVULGACAO } from "@/lib/jogos/assinatura-divulgacao";
import { sortear } from "@/lib/jogos/regras";

function premio(id: string, chanceBps: number, ativo = true): JogoPremio {
  return { id, jogoId: "teste", rotulo: id, tipo: "BRINDE", valorCentavos: 0, percentual: 0,
    servicoId: null, chanceBps, raridade: "COMUM", cor: "#ad8651", icone: "presente", ordem: 0,
    ativo, limiteMensal: null, estoque: null, custoCentavos: 0, criadoEm: new Date(0) };
}

it("reserva exatamente um em 10 mil resultados sem alterar a proporção dos demais", () => {
  const comuns = [premio("a", 2000), premio("b", 7000)];
  const assinatura = { ...premio(PREMIO_ASSINATURA_DIVULGACAO, 0, false), estoque: 0 };
  const [a, rara, b] = incluirAssinaturaDivulgacao(comuns, assinatura);
  const total = a.chanceBps + rara.chanceBps + b.chanceBps;
  expect(rara.chanceBps * 10_000).toBe(total);
  expect(a.chanceBps * 7).toBe(b.chanceBps * 2);
  expect(sortear([a, rara, b], a.chanceBps - 1).id).toBe("a");
  expect(sortear([a, rara, b], a.chanceBps).id).toBe(PREMIO_ASSINATURA_DIVULGACAO);
  expect(sortear([a, rara, b], a.chanceBps + rara.chanceBps - 1).id).toBe(PREMIO_ASSINATURA_DIVULGACAO);
  expect(sortear([a, rara, b], a.chanceBps + rara.chanceBps).id).toBe("b");
  expect(assinatura.ativo).toBe(false);
  expect(assinatura.estoque).toBe(0);
  expect(rara.estoque).toBeNull();
  expect(comuns.map(p => p.chanceBps)).toEqual([2000, 7000]);
});

import { describe, expect, it } from "vitest";
import { tarifaDeNatal } from "@/lib/agenda/natal-2026";
import { instanteLocal } from "@/lib/agenda/tempo";

const fuso = "America/Sao_Paulo";
const estado = { servicoId: "corte" };
const consultar = (data: string, minuto = 540, servicoId = "corte") =>
  tarifaDeNatal(estado, { servicoId, inicio: instanteLocal(data, minuto, fuso), fuso });

describe("Agenda de fim de ano de 2026", () => {
  it("aplica a tarifa de corte a todos os barbeiros nas seis datas aprovadas", () => {
    for (const dia of [21, 22, 23, 24, 30, 31]) {
      expect(consultar(`2026-12-${dia}`)).toMatchObject({ avulso: 8000, assinante: 6500 });
    }
    for (const dia of [20, 25, 26, 28, 29]) {
      expect(consultar(`2026-12-${dia}`, 20 * 60)).toBeNull();
    }
    expect(consultar("2027-01-01", 17 * 60)).toBeNull();
    expect(consultar("2026-12-24", 540, "barba")).toBeNull();
  });

  it("começa a cobrar no primeiro horário a partir do corte de cada dia", () => {
    for (const [dia, corte] of [[21, 1020], [22, 1020], [23, 720]]) {
      expect(consultar(`2026-12-${dia}`, corte - 1)?.aceitaPlano).toBe(true);
      expect(consultar(`2026-12-${dia}`, corte)?.aceitaPlano).toBe(false);
    }
    for (const dia of [24, 30, 31]) expect(consultar(`2026-12-${dia}`, 0)?.aceitaPlano).toBe(false);
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApuracaoCampeonato } from "@/components/campeonato/ApuracaoCampeonato";
import type { PainelCampeonato } from "@/lib/campeonato/painel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/campeonato/cliente", () => ({ enviarCampeonato: vi.fn() }));

type Dono = Extract<PainelCampeonato, { tipo: "dono" }>;

function renderizar(encerradoEm: Date | null) {
  const painel = {
    tipo: "dono", meuId: "p-dono", pessoas: [{ id: "p-dono", nome: "Ygor" }, { id: "p-outro", nome: "Tainan" }],
    info: { inicio: new Date("2026-11-10T03:00:00Z"), fim: new Date("2026-12-08T03:00:00Z"), encerradoEm },
    checklist: [{ id: "p-dono", nome: "Ygor", atribuidas: 4, validadasNoPrazo: 3, taxa: 0.75, posicao: 1, devolucoes: 0 }],
    vendas: [{ id: "p-outro", nome: "Tainan", registros: 3, confirmadas: 1, aguardando: 1, inaptas: 1, valorConfirmadoCentavos: 9999 }],
  } as Dono;
  return renderToStaticMarkup(createElement(ApuracaoCampeonato, { painel }));
}

describe("apuração da edição no BarberOS", () => {
  beforeEach(() => vi.setSystemTime(new Date("2026-11-26T13:00:00Z")));
  afterEach(() => vi.useRealTimers());

  it("mostra as tarefas validadas e distingue vendas confirmadas das pendentes", () => {
    const html = renderizar(null);
    expect(html).toContain("75%");
    expect(html).toContain("Em conferência");
    expect(html).toContain("Confirmadas");
    expect(html).toContain("R$");
    expect(html).toContain("99,99");
  });

  it("mantém os resultados visíveis e retira ações de escrita após o encerramento", () => {
    const aberto = renderizar(null);
    const encerrado = renderizar(new Date("2026-12-09T12:00:00Z"));
    expect(aberto).toContain("Registrar venda");
    expect(aberto).toContain("Buscar tarefas");
    expect(encerrado).toContain("75%");
    expect(encerrado).not.toContain("Registrar venda");
    expect(encerrado).not.toContain("Buscar tarefas");
  });
});

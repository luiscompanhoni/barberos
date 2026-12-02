import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CaixasBlack } from "@/components/jogos/caixas/CaixasBlack";
import { ModalResultado } from "@/components/jogos/kit/ModalResultado";
import { RoletaBlack } from "@/components/jogos/roleta/RoletaBlack";
import type { JogadaCliente, JogoCliente, ResultadoJogada } from "@/lib/jogos/tipos";

const jogo: JogoCliente = {
  id: "caixa-black", nome: "Caixa Black", tipo: "CAIXA", estreia: true, raridade: "RARO", fichas: 1,
  ativo: true, soAssinante: false, descricao: null, multiplicador: 100, premiosPorJogada: 1,
  proximaGratisEm: null, comoGanhar: [], fatias: [], vitrine: [], pendente: null,
};

function derrota(resultado: ResultadoJogada): JogadaCliente {
  return { id: "jogada", jogoId: "jogo", tipo: resultado.tipo, resultado, multiplicador: 100,
    vitoria: false, premios: [], criadoEm: "2026-11-24", revelada: false };
}

describe("estreia na área do cliente", () => {
  const resultados: [ResultadoJogada, string][] = [
    [{ tipo: "CAIXA", quantidade: 0 }, "A caixa veio vazia."],
    [{ tipo: "ROLETA", fatias: [], indice: 0 }, "O giro terminou em uma fatia sem prêmio."],
    [{ tipo: "RASPADINHA", grade: [], vencedoras: [] }, "Sua cartela não formou três símbolos iguais."],
  ];
  it.each(resultados)("explica o resultado sem prêmio de $tipo", (resultado, descricao) => {
    const html = renderToStaticMarkup(createElement(ModalResultado, {
      jogada: derrota(resultado), estreia: true, aoFechar: () => {},
    }));
    expect(html).toContain("Não foi dessa vez");
    expect(html).toContain(descricao);
    expect(html).toContain('href="/c/jogos"');
    expect(html).not.toContain("Resgatar prêmio");
    expect(html).not.toContain("Jogar de novo");
  });

  it("permite retomar a caixa com zero fichas e mantém o resultado em segredo", () => {
    const pendente = derrota({ tipo: "CAIXA", quantidade: 0 });
    const html = renderToStaticMarkup(createElement(CaixasBlack, { jogos: [{ ...jogo, fichas: 0, pendente }] }));
    expect(html).toContain("Continuar abertura");
    expect(html).not.toMatch(/garantid|veio vazia|prêmio guardado/i);
  });

  it("permite girar quando o servidor oferece apenas uma fatia", () => {
    const fatias = [{ id: "perda", rotulo: "Sem prêmio", cor: "#111111", tipo: "NADA", icone: "nada", raridade: "COMUM" }] satisfies JogoCliente["fatias"];
    const html = renderToStaticMarkup(createElement(RoletaBlack, { jogo: { ...jogo, fatias } }));
    const botao = html.match(/<button[^>]+aria-label="Girar a roleta"[^>]*>/)?.[0];
    expect(botao).toBeDefined();
    expect(botao).not.toContain("disabled");
  });
});

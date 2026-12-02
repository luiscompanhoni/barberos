import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LandingCampanha } from "@/components/campanhas/LandingCampanha";
import { RodaBlack } from "@/components/jogos/roleta/RodaBlack";
import type { Landing } from "@/lib/campanhas/link";
import type { FatiaRoleta } from "@/lib/jogos/tipos";

vi.mock("next/navigation", async importar => ({
  ...await importar<typeof import("next/navigation")>(), useRouter: () => ({ push: vi.fn() }),
}));

describe("identificação acessível da roleta", () => {
  it("distingue a demonstração sem prêmio da jogada real", () => {
    const real = renderToStaticMarkup(createElement(RodaBlack, { fatias: [], podeGirar: true }));
    const teste = renderToStaticMarkup(createElement(RodaBlack, { fatias: [], podeGirar: true, rotuloBotao: "TESTAR", rotuloAcessivel: "Testar a roleta sem gerar prêmio" }));
    expect(real).toContain('aria-label="Girar a roleta"');
    expect(teste).toContain('aria-label="Testar a roleta sem gerar prêmio"');
  });
});

describe("roleta de convite do Leonel", () => {
  const token = "rott_" + "a".repeat(32);
  const fatias = [
    { id: "hidr", rotulo: "Hidratação", cor: "#000", icone: "presente", tipo: "BRINDE", raridade: "COMUM", peso: 3 },
    { id: "sob", rotulo: "Sobrancelha", cor: "#fff", icone: "tesoura", tipo: "SERVICO", raridade: "COMUM", peso: 1 },
  ] satisfies FatiaRoleta[];
  const jogo = {
    id: "roleta-teste", tipo: "ROLETA", nome: "Roleta Black", roletaBlack: true,
    raridade: "COMUM", premiosPorJogada: 1, ativo: true, vencido: false, multiplicador: 100,
    vitrine: [], jogada: null, fatias,
  } satisfies NonNullable<Landing["jogo"]>;
  const tela = (dadosJogo: Landing["jogo"], jornada: boolean) =>
    renderToStaticMarkup(createElement(LandingCampanha, { token, dados: { nome: "João", barbearia: "Black Barber", jogo: dadosJogo }, jornada }));

  it("mostra nome público e distribui as fatias igualmente só na roleta do convite", () => {
    const convite = tela(jogo, true);
    const campanha = tela({ ...jogo, nome: "Roleta Black — Frio (rascunho)", roletaBlack: false }, false);
    expect(convite).toContain(">Roleta Black</h1>");
    expect(convite).not.toContain("Frio (rascunho)");
    expect(convite).not.toContain("crm-public-card");
    expect(convite).toContain("As chances variam por prêmio.");
    expect(convite).toContain("rotate(90 200 200)");
    expect(convite).toContain("rotate(270 200 200)");
    expect(campanha).toContain("Frio (rascunho)");
    expect(campanha).toContain("crm-public-card");
    expect(campanha).toContain("rotate(135 200 200)");
  });

  it("mostra o benefício antes da animação e deixa agendar sem girar", () => {
    const convite = tela({ ...jogo, hidratacao: true }, true);
    expect(convite).toContain(">Hidratação de presente</h1>");
    expect(convite).toContain('aria-label="Ver a animação da hidratação garantida"');
    expect(convite).toContain("Agendar corte com hidratação");
    expect(convite).not.toContain("As chances variam");
    expect(convite).not.toContain("Sobrancelha");
  });

  it("reabre a jogada gravada e conserva o link de login para agendar com o prêmio", () => {
    const html = tela({ ...jogo, jogada: {
      id: "giro", jogoId: jogo.id, tipo: "ROLETA", vitoria: true, multiplicador: 100, revelada: true, criadoEm: "2026-12-01",
      resultado: { tipo: "ROLETA", fatias: jogo.fatias, indice: 1 },
      premios: [{
        id: "premio", codigo: "TESTE", jogoId: jogo.id, rotulo: "Sobrancelha", tipo: "SERVICO", raridade: "COMUM", icone: "tesoura",
        valorCentavos: 0, percentual: 100, status: "DISPONIVEL", expiraEm: null, criadoEm: "2026-12-01", utilizadoEm: null, agendamento: null,
      }],
    } }, true);
    expect(html).toContain("0</b> giros disponíveis");
    expect(html).toContain("Revelar giro");
    expect(html).toContain(`href="/c/entrar?convite=${token}&amp;voltar=%2Fc%2Fagendar%3Fpremio%3Dpremio"`);
  });

  it("mantém jogo vencido sem botão de giro e sem expor o rótulo interno", () => {
    const vencido = tela({ ...jogo, vencido: true }, true);
    expect(vencido).toContain(">Roleta Black</h1>");
    expect(vencido).toContain("Esse presente venceu.");
    expect(vencido).not.toContain("Frio (rascunho)");
    expect(vencido).not.toContain('aria-label="Girar a roleta"');
  });
});

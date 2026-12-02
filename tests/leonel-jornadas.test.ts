import { describe, expect, it } from "vitest";
import { aberturaDaJornada, classificacaoDaPermissao, mensagemDaRetomada, instanteDeRetomada, instanteDeAjudaAposLeitura,
  mensagemDaAjudaQuente, segundaAjudaQuente } from "@/lib/convites/jornada-leonel";
import { destinoDaJornada, tokenDaJornada, tokenDeConvite, ehJornadaComRoleta, ehJornadaQuenteComAceite, previaDaRoleta } from "@/lib/convites/link";

describe("jornadas de campanha do Leonel", () => {
  const site = "http://localhost:3000";
  const agora = new Date("2026-11-22T12:00:00Z");
  const cincoHoras = new Date("2026-11-22T17:00:00Z");
  it("divide o quente em três balões e pergunta antes do link", () => {
    const quente = tokenDaJornada("quente", "a".repeat(32));
    const morno = tokenDaJornada("morno", "b".repeat(32));
    const link = destinoDaJornada(quente);
    const abertura = aberturaDaJornada("quente", "João Carlos", link);
    expect(abertura).toEqual([
      "Fala, João! Aqui é o Leonel da Black.",
      expect.stringMatching(/^Tem uma novidade boa pra ti!/),
      "Posso te mandar o link por aqui?",
    ]);
    expect(abertura.every(fala => !fala.includes(link))).toBe(true);
    expect(abertura.join(" ")).not.toMatch(/responda parar/i);
    const aberturaMorno = aberturaDaJornada("morno", "João Carlos", destinoDaJornada(morno));
    expect(aberturaMorno[1]).not.toBe(abertura[1]);
    expect(aberturaMorno.join(" ")).not.toMatch(/responda parar/i);
    expect(new URL(link, site).pathname).toBe("/c/entrar");
    expect(new URL(link, site).searchParams.get("convite")).toBe(quente);
    expect(tokenDeConvite(quente)).toBe(true);
    expect(ehJornadaQuenteComAceite(quente)).toBe(true);
    const legado = `appq_${"a".repeat(32)}`;
    expect(tokenDeConvite(legado)).toBe(true);
    expect(ehJornadaQuenteComAceite(legado)).toBe(false);
  });
  it.each([
    ["Sim, pode mandar!", true, "aceitou"], ["Manda o link do app", false, "aceitou"],
    ["Quero o link do app", false, "aceitou"], ["Não quero o link", true, "recusou"],
    ["Sim", false, null], ["Oi", true, null], ["Não precisa mandar o link", true, "recusou"],
  ] as const)("classifica a resposta %s à pergunta do link (%s)", (texto, perguntou, esperado) => {
    expect(classificacaoDaPermissao(texto, perguntou)).toBe(esperado);
  });
  it("retoma no dia seguinte às 9h locais e adapta a ajuda ao clique", () => {
    const saoPaulo = "America/Sao_Paulo";
    expect(segundaAjudaQuente(+new Date("2026-11-22T20:00:00Z"), saoPaulo)).toEqual(new Date("2026-11-23T12:00:00Z"));
    expect(mensagemDaAjudaQuente(0, false, false)).toContain("te mande o link");
    expect(mensagemDaAjudaQuente(0, true, true)).toContain("código");
  });
  it.each(["frio", "muitoFrio"] as const)("abre direto na roleta para %s e mantém o token no login posterior", segmento => {
    const token = tokenDaJornada(segmento, "c".repeat(32));
    expect(ehJornadaComRoleta(token)).toBe(true);
    expect(tokenDeConvite(token)).toBe(true);
    expect(new URL(destinoDaJornada(token), site).pathname).toBe(`/c/r/${token}`);
    const falas = aberturaDaJornada(segmento, "João", destinoDaJornada(token));
    expect(falas[1]).toMatch(/gira a roleta/i);
    expect(falas[2]).toBe(destinoDaJornada(token));
    expect(previaDaRoleta(token).openGraph).toMatchObject({ url: destinoDaJornada(token),
      images: [{ url: expect.stringContaining("/previa-roleta-ygor-v1.jpg"), width: 1200, height: 630 }] });
    expect(falas.join(" ")).not.toMatch(/responda parar/i);
  });
  it("espera cinco horas da última atividade e oferece ajuda adequada à etapa", () => {
    expect(instanteDeRetomada(agora)).toEqual(cincoHoras);
    expect(instanteDeAjudaAposLeitura(agora, cincoHoras)).toEqual(new Date("2026-11-22T18:00:00Z"));
    expect(mensagemDaRetomada("João", "cadastro").join(" ")).toContain("cadastro");
    expect(mensagemDaRetomada("João", "roleta").join(" ")).toContain("girar");
    expect(mensagemDaRetomada("João", "agenda").join(" ")).toContain("horário");
  });
});

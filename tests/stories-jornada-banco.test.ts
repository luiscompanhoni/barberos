import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { aceitarStories, limparStoriesExpirados, pararStories, PRAZO_STORIES_SEGUNDOS, registrarAberturaStories, registrarRotaStories, relatorioStories } from "@/lib/stories/servico";

const habilitado = process.env.TESTE_STORIES_LOCAL === "1";
const agora = new Date("2026-11-25T14:00:00.000Z");
const as = (segundos: number) => new Date(+agora + segundos * 1000);
const passado = as(-PRAZO_STORIES_SEGUNDOS - 1);
const fixture = () => db.cliente.create({ data: { nome: "Cliente teste Stories", telefone: randomUUID() } });

describe.skipIf(!habilitado)("jornada dos Stories no PostgreSQL descartável", () => {
  afterAll(() => db.$disconnect());

  it("deduplica abertura e rotas, vincula após login e confirma a abertura standalone sem cookies", async () => {
    const visita = randomUUID();
    const { id: clienteId } = await fixture();
    const registrar = (rota: "login" | "inicio" | "agenda", standalone: boolean, cliente: string | null, instante: number) =>
      registrarRotaStories({ visita, clienteId: cliente, rota, standalone }, as(instante));

    await Promise.all([registrarAberturaStories(visita, agora), registrarAberturaStories(visita, agora)]);
    expect(await db.storiesVisita.count({ where: { id: visita } })).toBe(1);
    expect(await registrar("login", true, null, 0)).toBe(false);
    expect(await aceitarStories(visita, as(10))).toBe(PRAZO_STORIES_SEGUNDOS - 10);
    expect(await registrar("login", true, null, 11)).toBe(true);
    expect(await db.storiesVisita.findUnique({ where: { id: visita } })).toMatchObject({ clienteId: null, instalouEm: null });
    expect(await registrar("inicio", false, clienteId, 12)).toBe(true);
    expect(await registrar("inicio", false, clienteId, 12)).toBe(true);
    expect(await registrar("agenda", false, clienteId, 13)).toBe(true);
    expect(await registrarRotaStories({ visita: null, clienteId, rota: "inicio", standalone: true }, as(14))).toBe(true);
    const linha = await db.storiesVisita.findUniqueOrThrow({ where: { id: visita } });
    expect(linha.clienteId).toBe(clienteId);
    expect(linha.instalouEm).toEqual(as(14));
    expect(linha.rotas).toEqual([
      { rota: "login", em: as(11).toISOString() }, { rota: "inicio", em: as(12).toISOString() },
      { rota: "agenda", em: as(13).toISOString() }, { rota: "inicio", em: as(14).toISOString() },
    ]);
    const painel = await relatorioStories(as(15));
    expect(painel.etapas).toEqual(expect.arrayContaining([{ rota: "agenda", visitas: 1 }]));
    expect(painel.clientes.find(cliente => cliente.clienteId === clienteId)).toMatchObject({ instalouEm: as(14), ultimaRota: "inicio" });
    expect(painel.appInstaladoConfirmado).toBeGreaterThanOrEqual(1);
    await db.cliente.delete({ where: { id: clienteId } });
    expect(await db.storiesVisita.findUnique({ where: { id: visita } })).toBeNull();
  });

  it("impede que outra conta tome a jornada e que um convidado marque o app como instalado", async () => {
    const visita = randomUUID();
    const clientes = await Promise.all([fixture(), fixture()]);
    await aceitarStories(visita, agora);
    const resultados = await Promise.all(clientes.map(c => registrarRotaStories({ visita, clienteId: c.id, rota: "inicio", standalone: false }, as(1))));
    expect(resultados.filter(Boolean)).toHaveLength(1);
    expect(await registrarRotaStories({ visita, clienteId: null, rota: "login", standalone: true }, as(2))).toBe(false);
    const linha = await db.storiesVisita.findUniqueOrThrow({ where: { id: visita } });
    expect(linha.rotas).toHaveLength(1);
    expect(linha.instalouEm).toBeNull();
  });

  it("permite retirar a escolha do navegador autenticado sem perder a contagem anônima", async () => {
    const visita = randomUUID();
    const { id: clienteId } = await fixture();
    await aceitarStories(visita, agora);
    await registrarRotaStories({ visita, clienteId, rota: "inicio", standalone: true }, as(1));
    await pararStories(visita, clienteId);
    expect(await db.storiesVisita.findUnique({ where: { id: visita } })).toMatchObject({
      clienteId: null, consentiuEm: null, instalouEm: null, ultimaVisitaEm: null, rotas: [],
    });
    expect(await registrarRotaStories({ visita: null, clienteId, rota: "inicio", standalone: true }, as(3))).toBe(false);
  });

  it("não acompanha visita antiga nem cliente excluído e remove ambos na limpeza", async () => {
    const vencida = randomUUID();
    const excluida = randomUUID();
    const { id: clienteId } = await fixture();
    await aceitarStories(vencida, passado);
    await aceitarStories(excluida, agora);
    await registrarRotaStories({ visita: excluida, clienteId, rota: "inicio", standalone: true }, as(1));
    expect(await aceitarStories(vencida, agora)).toBe(0);
    expect(await registrarRotaStories({ visita: vencida, clienteId: null, rota: "login", standalone: false }, agora)).toBe(false);
    await db.cliente.update({ where: { id: clienteId }, data: { excluidoEm: as(2) } });
    expect(await registrarRotaStories({ visita: excluida, clienteId, rota: "agenda", standalone: true }, as(3))).toBe(false);
    expect((await relatorioStories(as(3))).clientes.some(c => c.clienteId === clienteId)).toBe(false);
    await limparStoriesExpirados(as(4));
    expect(await db.storiesVisita.count({ where: { id: { in: [vencida, excluida] } } })).toBe(0);
  });
});

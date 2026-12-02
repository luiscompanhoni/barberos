import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/cliente/jogos/[id]/jogar/route";
import { assinarToken, COOKIE_SESSAO } from "@/lib/auth/token";
import { gerarHash } from "@/lib/auth/senha";
import { saldoDoCliente } from "@/lib/crescimento/saldo";
import { db } from "@/lib/db";
import { centralDoCliente, garantirJogos, jogar, jogarPelaCampanha } from "@/lib/jogos/motor";
import type { JogadaCliente } from "@/lib/jogos/tipos";

vi.mock("node:crypto", async original => {
  const crypto = await original<typeof import("node:crypto")>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const navegador = vi.hoisted(() => ({ token: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (nome: string) => nome === COOKIE_SESSAO ? { value: navegador.token } : undefined }),
  headers: async () => new Headers(),
}));

const habilitado = process.env.TESTE_ESTREIA_JOGOS === "1";
const banco = "barberos_ci_local_estreia_teste";
if (habilitado) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  const host = url.searchParams.get("host");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !["localhost", "127.0.0.1"].includes(url.hostname)
    || (host !== null && !host.startsWith("/")) || url.pathname !== "/" + banco) {
    throw new Error("Use o banco PostgreSQL local descartável da estreia.");
  }
}

const roleta = "roleta", caixa = "caixa-black", raspa = "raspadinha";
const trio = [roleta, caixa, raspa];
const extras = ["caixa-gold", "caixa-legend"];
const jogos = [...trio, ...extras];
const dia = 86_400_000;
const valor = 500;
let senhaHash: string;

async function criarCliente(comConta = true) {
  const telefone = "55319" + randomInt(10_000_000, 100_000_000);
  const nome = "Cliente fictício da estreia";
  return db.cliente.create({ data: {
    telefone, nome, criadoEm: new Date(Date.now() - 60 * dia),
    ...(comConta && { usuario: { create: { telefone, nome, papel: "CLIENTE", senhaHash, telefoneVerificadoEm: new Date() } } }),
  } });
}

const rodada = (clienteId: string, jogoId: string, chave = randomUUID()) => jogar(clienteId, jogoId, chave, { ip: null });
const rodadaNormal = (clienteId: string, jogoId: string) => jogar(clienteId, jogoId, randomUUID(), { ip: null, estreia: false });
const fichas = async (clienteId: string) => Object.fromEntries((await centralDoCliente(clienteId)).jogos.map(j => [j.id, j.fichas]));
const esperadas = (disponiveis: string[]) => Object.fromEntries(jogos.map(id => [id, Number(disponiveis.includes(id))]));
const credito = (jogoId: string) => db.jogoPremio.findFirstOrThrow({ where: { jogoId, tipo: "CREDITO", ativo: true } });

function postJogada(id: string, chave: string, estreia?: boolean) {
  return POST(new Request("http://localhost/api/cliente/jogos/" + id + "/jogar", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chave, estreia }),
  }), { params: Promise.resolve({ id }) });
}

async function fixarPremiado(clienteId: string, jogoPremiadoId: string) {
  await centralDoCliente(clienteId);
  const inscricao = await db.estreiaJogos.findUniqueOrThrow({ where: { clienteId } });
  expect(trio).toContain(inscricao.jogoPremiadoId);
  // Fixa só a escolha já persistida. Ficha, sorteio, estoque e carteira passam pelo motor real.
  await db.estreiaJogos.update({ where: { clienteId }, data: { jogoPremiadoId } });
}

function conferirResultado(j: JogadaCliente, ganha: boolean) {
  expect(j.vitoria).toBe(ganha);
  expect(j.premios).toHaveLength(ganha ? 1 : 0);
  if (ganha) expect(j.premios[0]).toMatchObject({ tipo: "CREDITO", valorCentavos: valor, status: "UTILIZADO" });
  const r = j.resultado;
  expect(r.tipo).toBe(j.tipo);
  if (r.tipo === "ROLETA") {
    const fatia = r.fatias[r.indice];
    expect(fatia.tipo).toBe(ganha ? "CREDITO" : "NADA");
    if (ganha) expect(fatia.valorCentavos).toBe(j.premios[0].valorCentavos);
  }
  if (r.tipo === "RASPADINHA") {
    expect(r.grade).toHaveLength(9);
    expect(r.vencedoras).toHaveLength(ganha ? 3 : 0);
    const simbolos = r.grade.map(c => c.simbolo);
    const trios = [...new Set(simbolos)].filter(s => simbolos.filter(c => c === s).length >= 3);
    expect(trios).toHaveLength(ganha ? 1 : 0);
    if (ganha) expect(r.vencedoras.map(i => simbolos[i])).toEqual(Array(3).fill(trios[0]));
  }
}

describe.skipIf(!habilitado)("estreia dos jogos com PostgreSQL", () => {
  beforeAll(async () => {
    expect(await db.$queryRaw`SELECT current_database() AS nome`).toEqual([{ nome: banco }]);
    await garantirJogos();
    await db.configuracao.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
    senhaHash = await gerarHash(randomUUID());
  });
  beforeEach(async () => {
    await db.jogo.updateMany({ where: { id: { in: jogos } }, data: {
      ativo: true, inicioEm: null, fimEm: null, limitePorPessoaMes: null, soAssinante: false,
      contarDesde: new Date(Date.now() - 60 * dia), gratisACadaDias: 0, jogadasPorAtendimento: 1,
    } });
    await db.jogo.update({ where: { id: caixa }, data: { premiosPorJogada: 3, raridade: "RARO" } });
    await db.jogoPremio.updateMany({ where: { jogoId: { in: trio } }, data: { ativo: false } });
    await db.jogoPremio.createMany({ data: trio.map(jogoId => ({
      jogoId, tipo: "CREDITO", rotulo: "Crédito do teste", valorCentavos: valor, cor: "#121212",
      chanceBps: jogoId === caixa ? 10000 : 5000, estoque: 10,
    })) });
    await db.jogoPremio.createMany({ data: [roleta, raspa].map(jogoId => ({
      jogoId, tipo: "NADA", rotulo: "Sem prêmio", cor: "#222222", chanceBps: 5000,
    })) });
  });
  afterAll(async () => { await db.$disconnect(); });

  it.each([
    { ordem: [roleta, caixa, raspa], premio: roleta },
    { ordem: [roleta, raspa, caixa], premio: raspa },
    { ordem: [caixa, roleta, raspa], premio: raspa },
    { ordem: [caixa, raspa, roleta], premio: caixa },
    { ordem: [raspa, roleta, caixa], premio: caixa },
    { ordem: [raspa, caixa, roleta], premio: roleta },
  ])("entrega exatamente um prêmio na ordem $ordem (ganha em $premio)", async ({ ordem, premio }) => {
    const c = await criarCliente();
    expect(await fichas(c.id)).toEqual(esperadas(trio));
    expect((await centralDoCliente(c.id)).jogos.find(j => j.id === caixa)?.raridade).toBe("RARO");
    expect(await db.jogoPremio.count({ where: { jogoId: caixa, tipo: "NADA", ativo: true } })).toBe(0);
    await fixarPremiado(c.id, premio);
    for (const [i, jogoId] of ordem.entries()) {
      const chave = randomUUID();
      const j = await rodada(c.id, jogoId, chave);
      conferirResultado(j, jogoId === premio);
      expect((await centralDoCliente(c.id)).jogos.find(g => g.id === jogoId)?.pendente?.id).toBe(j.id);
      expect(await rodada(c.id, jogoId, chave)).toEqual(j);
      expect(await fichas(c.id)).toEqual(esperadas(ordem.slice(i + 1)));
      expect(await saldoDoCliente(c.id)).toBe(ordem.slice(0, i + 1).includes(premio) ? valor : 0);
      expect((await credito(jogoId)).estoque).toBe(jogoId === premio ? 9 : 10);
      expect(await rodada(c.id, jogoId)).toEqual(j);
      await expect(rodadaNormal(c.id, jogoId)).rejects.toMatchObject({ codigo: "sem_jogadas" });
    }
    expect(await db.jogada.count({ where: { clienteId: c.id, origem: "ESTREIA" } })).toBe(3);
    expect(await db.premioGanho.count({ where: { clienteId: c.id } })).toBe(1);
    expect(await db.beneficio.count({ where: { clienteId: c.id } })).toBe(1);
  });

  it("duas abas inscrevem uma vez e toques simultâneos consomem no máximo uma tentativa por jogo", async () => {
    const c = await criarCliente();
    const leituras = await Promise.all([fichas(c.id), fichas(c.id)]);
    expect(leituras).toEqual([esperadas(trio), esperadas(trio)]);
    const chave = randomUUID();
    const [a, b] = await Promise.all([rodada(c.id, roleta, chave), rodada(c.id, roleta, chave)]);
    expect(b).toEqual(a);
    const [caixa1, caixa2, raspadinha] = await Promise.all([rodada(c.id, caixa), rodada(c.id, caixa), rodada(c.id, raspa)]);
    expect(caixa2).toEqual(caixa1);
    expect(raspadinha.jogoId).toBe(raspa);
    expect(await db.jogada.count({ where: { clienteId: c.id } })).toBe(3);
    expect(await db.premioGanho.count({ where: { clienteId: c.id } })).toBe(1);
    expect(await saldoDoCliente(c.id)).toBe(valor);
    expect(await fichas(c.id)).toEqual(esperadas([]));
  });

  it("primeira jogada direta inicia a estreia sem depender de uma visita à central", async () => {
    const c = await criarCliente();
    const j = await rodada(c.id, raspa);
    expect(await db.jogada.findUniqueOrThrow({ where: { id: j.id } })).toMatchObject({ origem: "ESTREIA" });
    expect(await fichas(c.id)).toEqual(esperadas([roleta, caixa]));
    await rodada(c.id, roleta);
    await rodada(c.id, caixa);
    expect(await saldoDoCliente(c.id)).toBe(valor);
  });

  it("disputa da última unidade preserva o direito da outra conta até a reposição", async () => {
    const clientes = await Promise.all([criarCliente(), criarCliente()]);
    await Promise.all(clientes.map(c => fixarPremiado(c.id, caixa)));
    const p = await credito(caixa);
    await db.jogoPremio.update({ where: { id: p.id }, data: { estoque: 1 } });
    const chaves = clientes.map(() => randomUUID());
    const tentativas = await Promise.allSettled(clientes.map((c, i) => rodada(c.id, caixa, chaves[i])));
    const pendente = tentativas.findIndex(t => t.status === "rejected");
    expect(tentativas.filter(t => t.status === "fulfilled")).toHaveLength(1);
    expect(tentativas[pendente]).toMatchObject({ status: "rejected", reason: { codigo: "sem_premios" } });
    const c = clientes[pendente];
    expect(await saldoDoCliente(c.id)).toBe(0);
    expect(await db.jogada.count({ where: { clienteId: c.id } })).toBe(0);
    expect((await credito(caixa)).estoque).toBe(0);
    await db.jogoPremio.update({ where: { id: p.id }, data: { estoque: 1 } });
    conferirResultado(await rodada(c.id, caixa, chaves[pendente]), true);
    expect(await saldoDoCliente(c.id)).toBe(valor);
    expect((await credito(caixa)).estoque).toBe(0);
  });

  it.each(["antes", "depois"])("presente acessado %s da central não consome a estreia", async quando => {
    const c = await criarCliente();
    if (quando === "depois") await fixarPremiado(c.id, raspa);
    const nada = await db.jogoPremio.findFirstOrThrow({ where: { jogoId: roleta, tipo: "NADA", ativo: true } });
    await db.jogoPremio.update({ where: { id: nada.id }, data: { ativo: false } });
    const campanha = await db.campanha.create({ data: {
      nome: "Ensaio da estreia", mensagem: "{link}", segmentos: ["frio"], limiteDiario: 1, jogoId: roleta,
    } });
    const token = randomUUID();
    await db.campanhaEnvio.create({ data: { campanhaId: campanha.id, clienteId: c.id, status: "ENVIADO", token, lote: 1, enviadoEm: new Date() } });
    const presente = await jogarPelaCampanha(token, { ip: null });
    expect(presente.jogada.vitoria).toBe(true);
    expect(await jogarPelaCampanha(token, { ip: null })).toEqual({ jogada: presente.jogada, jaJogou: true });
    if (quando === "antes") await fixarPremiado(c.id, raspa);
    await db.jogoPremio.update({ where: { id: nada.id }, data: { ativo: true } });
    expect(await fichas(c.id)).toEqual(esperadas(trio));
    for (const jogoId of trio) conferirResultado(await rodada(c.id, jogoId), jogoId === raspa);
    expect(await db.jogada.count({ where: { clienteId: c.id, origem: "CAMPANHA" } })).toBe(1);
    expect(await db.jogada.count({ where: { clienteId: c.id, origem: "ESTREIA" } })).toBe(3);
    expect(await saldoDoCliente(c.id)).toBe(2 * valor);
  });

  it("abre a Black exclusiva uma vez para o avulso e restabelece as regras de plano e limite", async () => {
    const c = await criarCliente();
    await db.jogo.update({ where: { id: caixa }, data: { soAssinante: true, limitePorPessoaMes: 0 } });
    expect(await fichas(c.id)).toEqual(esperadas(trio));
    expect((await centralDoCliente(c.id)).jogos.find(j => j.id === caixa)).toMatchObject({ soAssinante: false, fichas: 1 });
    for (const jogoId of trio) await rodada(c.id, jogoId);
    expect(await saldoDoCliente(c.id)).toBe(valor);
    await db.fichaJogo.create({ data: { clienteId: c.id, jogoId: caixa, origem: "MANUAL", referencia: randomUUID() } });
    expect((await centralDoCliente(c.id)).jogos.find(j => j.id === caixa)).toMatchObject({ soAssinante: true, fichas: 0 });
    await expect(rodadaNormal(c.id, caixa)).rejects.toMatchObject({ codigo: "so_assinante" });
    await db.jogo.update({ where: { id: caixa }, data: { soAssinante: false } });
    await expect(rodadaNormal(c.id, caixa)).rejects.toMatchObject({ codigo: "limite_mes" });
    await db.jogo.update({ where: { id: caixa }, data: { limitePorPessoaMes: 1 } });
    expect((await rodadaNormal(c.id, caixa)).premios).toHaveLength(3);
  });

  it.each(trio.flatMap(ultimo => [true, false].map(ganha => ({ ultimo, ganha }))))(
    "última jogada em duas abas preserva a ficha normal ($ultimo, vitória: $ganha)", async ({ ultimo, ganha }) => {
      const c = await criarCliente();
      const anteriores = trio.filter(id => id !== ultimo);
      await fixarPremiado(c.id, ganha ? ultimo : anteriores[0]);
      for (const id of anteriores) await rodada(c.id, id);
      const normal = await db.fichaJogo.create({ data: { clienteId: c.id, jogoId: ultimo, origem: "MANUAL", referencia: randomUUID() } });
      vi.stubEnv("SESSION_SECRET", randomUUID());
      try {
        navegador.token = await assinarToken({ usuarioId: c.usuarioId!, clienteId: c.id, barbeiroId: null, papel: "CLIENTE", nome: c.nome });
        const confirmar = async (estreia?: boolean) => {
          const resposta = await postJogada(ultimo, randomUUID(), estreia);
          expect(resposta.status).toBe(201);
          return await resposta.json() as JogadaCliente;
        };
        const [a, b] = await Promise.all([confirmar(true), confirmar(true)]);
        expect(b).toEqual(a);
        conferirResultado(a, ganha);
        await db.jogada.update({ where: { id: a.id }, data: { reveladaEm: new Date() } });
        expect(await confirmar()).toEqual({ ...a, revelada: true }); // aba anterior à atualização do app
        expect(await db.jogada.count({ where: { clienteId: c.id } })).toBe(3);
        expect(await db.premioGanho.count({ where: { clienteId: c.id } })).toBe(1);
        expect(await saldoDoCliente(c.id)).toBe(valor);
        expect((await db.fichaJogo.findUniqueOrThrow({ where: { id: normal.id } })).jogadaId).toBeNull();
        expect((await centralDoCliente(c.id)).jogos.find(j => j.id === ultimo)).toMatchObject({ estreia: false, fichas: 1 });
        const seguinte = await confirmar(false);
        expect((await db.fichaJogo.findUniqueOrThrow({ where: { id: normal.id } })).jogadaId).toBe(seguinte.id);
        expect(await confirmar(true)).toEqual({ ...a, revelada: true });
      } finally {
        navegador.token = "";
        vi.unstubAllEnvs();
      }
    },
  );

  it("primeiro POST direto no vencedor esgotado preserva a escolha e o direito até a reposição", async () => {
    const c = await criarCliente();
    const p = await credito(caixa);
    await db.jogoPremio.update({ where: { id: p.id }, data: { estoque: 0 } });
    vi.stubEnv("SESSION_SECRET", randomUUID());
    try {
      navegador.token = await assinarToken({ usuarioId: c.usuarioId!, clienteId: c.id, barbeiroId: null, papel: "CLIENTE", nome: c.nome });
      const chave = randomUUID();
      const post = (id: string) => postJogada(id, chave);
      expect(await db.estreiaJogos.findUnique({ where: { clienteId: c.id } })).toBeNull();
      // Apenas a escolha inicial precisa cair na caixa. Todos os sorteios de prêmios usam o crypto real.
      vi.mocked<(max: number) => number>(randomInt).mockReturnValueOnce(trio.indexOf(caixa));
      for (let i = 0; i < 2; i++) {
        const resposta = await post(caixa);
        expect(resposta.status).toBe(409);
        expect(await resposta.json()).toMatchObject({ codigo: "sem_premios" });
        expect(await db.estreiaJogos.findUniqueOrThrow({ where: { clienteId: c.id } })).toMatchObject({ jogoPremiadoId: caixa, concluidaEm: null });
        expect(await db.jogada.count({ where: { clienteId: c.id } })).toBe(0);
        expect(await saldoDoCliente(c.id)).toBe(0);
      }
      expect(await fichas(c.id)).toEqual(esperadas(trio));
      await db.jogoPremio.update({ where: { id: p.id }, data: { estoque: 1 } });
      const obtida = await post(caixa);
      expect(obtida.status).toBe(201);
      const j = await obtida.json();
      conferirResultado(j, true);
      expect(await (await post(caixa)).json()).toEqual(j);
      const conflito = await post(roleta);
      expect(conflito.status).toBe(409);
      expect(await conflito.json()).toMatchObject({ codigo: "chave" });
      expect(await fichas(c.id)).toEqual(esperadas([roleta, raspa]));
      expect((await credito(caixa)).estoque).toBe(0);
      expect(await saldoDoCliente(c.id)).toBe(valor);
      expect(await db.premioGanho.count({ where: { clienteId: c.id } })).toBe(1);
    } finally {
      navegador.token = "";
      vi.unstubAllEnvs();
    }
  });

  it("a mesma chave simultânea em dois jogos pertence apenas à primeira rodada confirmada", async () => {
    const c = await criarCliente();
    const chave = randomUUID();
    const tentativas = await Promise.allSettled([rodada(c.id, roleta, chave), rodada(c.id, caixa, chave)]);
    expect(tentativas.filter(t => t.status === "fulfilled")).toHaveLength(1);
    expect(tentativas.filter(t => t.status === "rejected")).toEqual([{ status: "rejected", reason: expect.objectContaining({ codigo: "chave" }) }]);
    const confirmada = await db.jogada.findUniqueOrThrow({ where: { chave } });
    expect(await fichas(c.id)).toEqual(esperadas(trio.filter(j => j !== confirmada.jogoId)));
  });

  it("jogo pausado sai da central e volta com a mesma tentativa após reativação", async () => {
    const c = await criarCliente();
    await fixarPremiado(c.id, caixa);
    await db.jogo.update({ where: { id: caixa }, data: { ativo: false } });
    expect((await centralDoCliente(c.id)).jogos.map(j => j.id)).not.toContain(caixa);
    await expect(rodada(c.id, caixa)).rejects.toMatchObject({ codigo: "desligado" });
    expect(await db.jogada.count({ where: { clienteId: c.id } })).toBe(0);
    await db.jogo.update({ where: { id: caixa }, data: { ativo: true } });
    expect(await fichas(c.id)).toEqual(esperadas(trio));
    conferirResultado(await rodada(c.id, caixa), true);
  });

  it("conta com jogada anterior continua com as regras legadas", async () => {
    const c = await criarCliente(false);
    expect(await fichas(c.id)).toEqual(esperadas([]));
    await db.fichaJogo.create({ data: { clienteId: c.id, jogoId: caixa, origem: "MANUAL", referencia: randomUUID() } });
    const chave = randomUUID();
    const antiga = await rodada(c.id, caixa, chave);
    expect(antiga.premios).toHaveLength(3);
    await db.cliente.update({ where: { id: c.id }, data: { usuario: { create: { telefone: c.telefone, nome: c.nome, papel: "CLIENTE", senhaHash } } } });
    await db.jogo.update({ where: { id: roleta }, data: { gratisACadaDias: 7 } });
    expect(await fichas(c.id)).toEqual(esperadas([roleta]));
    expect(await rodada(c.id, caixa, chave)).toEqual(antiga);
    await rodada(c.id, roleta);
    expect(await db.jogada.count({ where: { clienteId: c.id, origem: "GRATIS" } })).toBe(1);
    expect(await db.estreiaJogos.findUnique({ where: { clienteId: c.id } })).toBeNull();
  });

  it("gratuidade semanal começa a contar na conclusão da estreia, mesmo para conta antiga", async () => {
    const c = await criarCliente();
    await db.usuario.update({ where: { id: c.usuarioId! }, data: { criadoEm: new Date(Date.now() - 30 * dia) } });
    await db.jogo.update({ where: { id: roleta }, data: { gratisACadaDias: 7 } });
    for (const jogoId of trio) await rodada(c.id, jogoId);
    const conclusao = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(conclusao + 6 * dia);
      expect((await fichas(c.id))[roleta]).toBe(0);
      vi.setSystemTime(conclusao + 7 * dia + 1000);
      expect((await fichas(c.id))[roleta]).toBe(1);
      const semanal = await rodadaNormal(c.id, roleta);
      expect(await db.jogada.findUniqueOrThrow({ where: { id: semanal.id } })).toMatchObject({ origem: "GRATIS" });
      expect((await fichas(c.id))[roleta]).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("21/8/1 fichas antigas e visitas importadas anteriores à conta não geram uma quarta jogada", async () => {
    const c = await criarCliente();
    await db.usuario.update({ where: { id: c.usuarioId! }, data: { criadoEm: new Date(Date.now() - 4 * 3_600_000) } });
    const [barbeiro, servico] = await Promise.all([
      db.barbeiro.create({ data: { nome: "Barbeiro de teste", usuario: { create: { nome: "Barbeiro de teste", telefone: randomUUID(), papel: "BARBEIRO" } } } }),
      db.servico.create({ data: { nome: "Serviço de teste", duracaoMin: 30, precoCentavos: 5000 } }),
    ]);
    const visita = (inicio: Date) => ({
      clienteId: c.id, barbeiroId: barbeiro.id, servicoId: servico.id, inicio, fim: new Date(+inicio + 1800000),
      origem: "RECEPCAO" as const, status: "CONCLUIDO" as const, precoCentavos: 5000,
    });
    const anteriores = Array.from({ length: 21 }, (_, i) => ({ ...visita(new Date(Date.now() - (i + 1) * dia)), id: randomUUID() }));
    await db.agendamento.createMany({ data: anteriores });
    for (const [jogoId, qtd] of [[roleta, 21], [caixa, 8], [raspa, 1]] as const) {
      await db.fichaJogo.createMany({ data: anteriores.slice(0, qtd).map(a => ({
        clienteId: c.id, jogoId, origem: "ATENDIMENTO", referencia: a.id + ":1", criadoEm: a.inicio,
      })) });
    }
    await db.jogo.update({ where: { id: roleta }, data: { gratisACadaDias: 7 } });
    expect(await fichas(c.id)).toEqual(esperadas(trio));
    for (const id of trio) await rodada(c.id, id);
    await db.agendamento.create({ data: visita(new Date(Date.now() - 22 * dia)) });
    expect(await fichas(c.id)).toEqual(esperadas([]));
    for (const id of jogos) await expect(rodadaNormal(c.id, id)).rejects.toMatchObject({ codigo: "sem_jogadas" });
    expect(await db.jogada.count({ where: { clienteId: c.id } })).toBe(3);
    const novaVisita = await db.agendamento.create({ data: visita(new Date(Date.now() - 2 * 3_600_000)) });
    expect((await fichas(c.id))[roleta]).toBe(1);
    const conquistada = await rodadaNormal(c.id, roleta);
    expect(await db.fichaJogo.findUniqueOrThrow({ where: { jogadaId: conquistada.id } })).toMatchObject({
      origem: "ATENDIMENTO", referencia: novaVisita.id + ":1",
    });
    expect((await fichas(c.id))[roleta]).toBe(0);
  });
});

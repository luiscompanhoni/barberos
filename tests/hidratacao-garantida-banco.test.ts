import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { criarAgendamento } from "@/lib/agenda/agendamentos";
import { dataLocal, instanteLocal, somarDias } from "@/lib/agenda/tempo";
import { landingDaCampanha } from "@/lib/campanhas/link";
import { abrirComanda } from "@/lib/comandas/servico";
import { db } from "@/lib/db";
import { centralDoCliente, jogar, jogarPelaCampanha } from "@/lib/jogos/motor";
import { CAMPANHAS_HIDRATACAO, JOGO_HIDRATACAO, SERVICO_HIDRATACAO_BLACK } from "@/lib/jogos/hidratacao-campanha";
import { validarPremio } from "@/lib/jogos/premios";

const habilitado = process.env.TESTE_HIDRATACAO_LOCAL === "1";
if (habilitado) {
  const banco = new URL(process.env.DATABASE_URL ?? "");
  if (!["127.0.0.1", "localhost"].includes(banco.hostname) || !/^\/leonel_hidratacao_\w+_teste$/.test(banco.pathname)) {
    throw new Error("Use um banco descartável local para testar a hidratação.");
  }
}

describe.skipIf(!habilitado)("benefício garantido no caminho real de agendamento", () => {
  afterAll(async () => { vi.unstubAllEnvs(); await db.$disconnect(); });

  it("entrega um vale sem sorteio, reserva corte e hidratação no mesmo horário e cobra só o corte", async () => {
    vi.stubEnv("AMBIENTE", "homologacao");
    vi.stubEnv("WHATSAPP_PROVIDER", "simulador");
    const fuso = "America/Sao_Paulo";
    await db.configuracao.upsert({ where: { id: 1 }, create: { id: 1, fuso }, update: { fuso } });
    const cliente = await db.cliente.create({ data: { nome: "Cliente de teste", telefone: "5531990000001" } });
    const dono = await db.usuario.create({ data: { nome: "Dono de teste", papel: "DONO", telefone: randomUUID() } });
    const profissional = await db.usuario.create({ data: { nome: "Barbeiro de teste", papel: "BARBEIRO", telefone: randomUUID() } });
    const barbeiro = await db.barbeiro.create({ data: { nome: profissional.nome, usuarioId: profissional.id } });
    const hidratacao = await db.servico.create({ data: { id: SERVICO_HIDRATACAO_BLACK, nome: "Hidratação", precoCentavos: 3000, duracaoMin: 10 } });
    const corte = await db.servico.create({ data: { nome: "Corte de cabelo", precoCentavos: 6500, duracaoMin: 40 } });
    await db.barbeiroServico.createMany({ data: [corte, hidratacao].map(s => ({ barbeiroId: barbeiro.id, servicoId: s.id })) });
    await db.expedientePadrao.createMany({ data: Array.from({ length: 7 }, (_, diaSemana) => ({
      barbeiroId: barbeiro.id, diaSemana, inicioMin: 480, fimMin: 1260,
    })) });
    const original = await db.jogo.create({ data: { id: "roleta-original-controle", nome: "Catálogo original", tipo: "ROLETA",
      premios: { create: { rotulo: "Corte grátis", tipo: "SERVICO", servicoId: corte.id, chanceBps: 10000, cor: "#111111" } } } });
    const preparar = () => execFileSync("./node_modules/.bin/tsx", ["scripts/preparar-hidratacao-garantida.ts"], { env: {
      ...process.env, BARBEROS_HIDRATACAO_DONO_ID: dono.id, BARBEROS_HIDRATACAO_PREPARAR: "true",
    }, encoding: "utf8" });
    esperarPreparacao(preparar());
    esperarPreparacao(preparar());
    expect(await db.jogoPremio.count({ where: { jogoId: original.id } })).toBe(1);
    expect(await db.campanha.count({ where: { jogoId: JOGO_HIDRATACAO, status: "PAUSADA" } })).toBe(2);
    const tokenA = "rotf_" + randomBytes(16).toString("hex");
    const tokenB = "rotm_" + randomBytes(16).toString("hex");
    const tokenEncaminhado = "rotf_" + randomBytes(16).toString("hex");
    await db.campanhaEnvio.createMany({ data: [
      { campanhaId: CAMPANHAS_HIDRATACAO.frio, token: tokenA },
      { campanhaId: CAMPANHAS_HIDRATACAO.muitoFrio, token: tokenB },
    ].map(d => ({ ...d, clienteId: cliente.id, status: "ENVIADO", enviadoEm: new Date(), lote: 1 })) });
    const fora = await db.campanha.create({ data: { nome: "Outro público", jogoId: JOGO_HIDRATACAO, segmentos: ["quente"],
      mensagem: "Outro público", limiteDiario: 1 } });
    await db.campanhaEnvio.create({ data: { campanhaId: fora.id, token: tokenEncaminhado, clienteId: cliente.id, status: "ENVIADO", enviadoEm: new Date(), lote: 1 } });
    expect(await landingDaCampanha(tokenA)).toMatchObject({ jogo: { hidratacao: true, fatias: [{ tipo: "SERVICO" }] } });
    expect(await landingDaCampanha(tokenEncaminhado)).toBeNull();
    await expect(jogarPelaCampanha(tokenEncaminhado, { ip: null })).rejects.toThrow();
    const [a, b] = await Promise.all([tokenA, tokenB].map(t => jogarPelaCampanha(t, { ip: null })));
    expect(a.jogada.id).toBe(b.jogada.id);
    expect(a.jogada.premios).toHaveLength(1);
    expect(a.jogada.resultado).toMatchObject({ tipo: "ROLETA", indice: 0, fatias: [{ tipo: "SERVICO" }] });
    expect((await centralDoCliente(cliente.id)).jogos.some(j => j.id === JOGO_HIDRATACAO)).toBe(false);
    await expect(jogar(cliente.id, JOGO_HIDRATACAO, randomUUID(), { ip: null })).rejects.toThrow("Jogada inválida");

    const premioId = a.jogada.premios[0].id;
    const dia = somarDias(dataLocal(Date.now(), fuso), 1);
    const inicio = new Date(instanteLocal(dia, 600, fuso));
    const ator = { usuarioId: dono.id, nome: dono.nome, papel: dono.papel, barbeiroId: null, clienteId: null };
    const dados = { cliente: { id: cliente.id }, origem: "SITE" as const, barbeiroId: barbeiro.id, servicoId: corte.id, inicio, premioId };
    await expect(criarAgendamento(dados, ator)).rejects.toMatchObject({ codigo: "hidratacao_corte" });
    expect(await db.agendamento.count({ where: { clienteId: cliente.id } })).toBe(0);
    const ag = await criarAgendamento({ ...dados, servicosAdicionais: [hidratacao.id] }, ator);
    expect(+ag.fim - +ag.inicio).toBe(50 * 60_000);
    expect(await db.premioGanho.findUnique({ where: { id: premioId } })).toMatchObject({ status: "RESERVADO", agendamentoId: ag.id });

    await db.agendamento.update({ where: { id: ag.id }, data: { status: "CHEGOU" } });
    const comanda = await abrirComanda(ator, { agendamentoId: ag.id });
    const itens = await db.itemComanda.findMany({ where: { comandaId: comanda.id }, select: { descricao: true, precoUnitCentavos: true } });
    expect(itens).toHaveLength(2);
    expect(itens).toEqual(expect.arrayContaining([
      { descricao: expect.stringContaining("Corte"), precoUnitCentavos: 6500 },
      { descricao: expect.stringContaining("Hidratação"), precoUnitCentavos: 0 },
    ]));
    await validarPremio(ator, premioId, { comandaId: comanda.id });
    expect(await db.premioGanho.findUnique({ where: { id: premioId } })).toMatchObject({ status: "UTILIZADO" });
  }, 15_000);
});

function esperarPreparacao(stdout: string) {
  expect(stdout).toContain("As duas campanhas ficaram pausadas.");
}

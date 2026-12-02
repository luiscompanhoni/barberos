import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { landingDaCampanha, roletaComEnvioReservado } from "@/lib/campanhas/link";
import { idModeloSegmento } from "@/lib/campanhas/modelos-segmento";
import { rodarRetomadas } from "@/lib/convites/retomadas";
import { db } from "@/lib/db";
import { PLANO_ASSINATURA_DIVULGACAO, PREMIO_ASSINATURA_DIVULGACAO } from "@/lib/jogos/assinatura-divulgacao";
import { jogarPelaCampanha } from "@/lib/jogos/motor";
import { reservarPremio, validarPremio } from "@/lib/jogos/premios";
import { iniciarConviteApp } from "@/lib/whatsapp/convite-app";
import { obterConversa } from "@/lib/whatsapp/conversas";
import { registrarStatus } from "@/lib/whatsapp/status";

vi.mock("node:crypto", async importar => {
  const real = await importar<typeof import("node:crypto")>();
  return { ...real, randomInt: vi.fn(real.randomInt) };
});

const habilitado = process.env.TESTE_CONVITE_APP_LOCAL === "1";
if (habilitado) {
  const banco = new URL(process.env.DATABASE_URL ?? "");
  if (!["127.0.0.1", "localhost"].includes(banco.hostname) || !banco.pathname.includes("teste")) {
    throw new Error("Use um banco de testes local descartável.");
  }
}

describe.skipIf(!habilitado)("convite de teste individual no simulador", () => {
  const campanhaId = "teste-automatico-leonel-frio";
  async function prepararRoleta() {
    const jogo = await db.jogo.create({ data: { id: randomUUID(), nome: "Roleta individual", tipo: "ROLETA", ativo: false, inicioEm: new Date(Date.now() + 7 * 86_400_000),
      premios: { create: { tipo: "DESCONTO", rotulo: "Desconto teste", percentual: 10, cor: "#000000", chanceBps: 10000 } } } });
    await db.campanha.upsert({ where: { id: campanhaId }, update: { jogoId: jogo.id, status: "PAUSADA" }, create: {
      id: campanhaId, nome: "Teste individual", segmentos: [], mensagem: "{link}", limiteDiario: 1, jogoId: jogo.id, status: "PAUSADA",
    } });
    return jogo;
  }
  beforeAll(async () => {
    vi.stubEnv("SITE_URL", "https://black.exemplo.test");
    vi.stubEnv("AMBIENTE", "homologacao");
    vi.stubEnv("WHATSAPP_PROVIDER", "simulador");
    vi.stubEnv("WHATSAPP_ATENDIMENTO_APOS_PILOTO", "true");
    for (const flag of ["WHATSAPP_ATENDIMENTO_IA_PAGA", "WHATSAPP_ATENDIMENTO_TESTE_EQUIPE", "WHATSAPP_PILOTO_ENTREVISTAS_HABILITADO", "BARBEROS_QUARENTENA_RESTAURACAO"]) vi.stubEnv(flag, "false");
    await db.configuracao.upsert({ where: { id: 1 }, create: { id: 1, botAtivo: true }, update: { botAtivo: true } });
  });
  afterAll(async () => { vi.unstubAllEnvs(); await db.$disconnect(); });

  it("exige o dono ativo no próprio telefone e revalida a campanha em cada etapa", async () => {
    const telefone = "55479" + randomInt(10000000, 99999999);
    const cliente = await db.cliente.create({ data: { nome: "Cliente sintético", telefone, aceitaMensagens: true } });
    const c = await obterConversa(telefone);
    const dono = await db.usuario.create({ data: { nome: "Dono sintético", telefone, papel: "GERENTE" } });
    const jogo = await prepararRoleta();
    const abrir = () => iniciarConviteApp(c.id, dono.id, false, true);
    vi.stubEnv("WHATSAPP_ENVIOS_BLOQUEADOS", "false");
    await expect(abrir()).rejects.toMatchObject({ status: 403 });
    await db.usuario.update({ where: { id: dono.id }, data: { papel: "DONO", ativo: false } });
    await expect(abrir()).rejects.toMatchObject({ status: 403 });
    await db.usuario.update({ where: { id: dono.id }, data: { ativo: true, telefone: randomUUID() } });
    await expect(abrir()).rejects.toMatchObject({ status: 403 });
    await db.usuario.update({ where: { id: dono.id }, data: { telefone } });
    vi.stubEnv("WHATSAPP_ENVIOS_BLOQUEADOS", "true");
    await expect(abrir()).rejects.toMatchObject({ status: 409 });
    expect(await db.mensagem.count({ where: { conversaId: c.id } })).toBe(0);
    vi.stubEnv("WHATSAPP_ENVIOS_BLOQUEADOS", "false");
    await db.conversa.update({ where: { id: c.id }, data: { instagramIgsid: randomUUID() } });
    await expect(abrir()).rejects.toThrow(/WhatsApp/);
    expect(await db.jornadaConviteApp.findUnique({ where: { conversaId: c.id } })).toBeNull();
    await db.conversa.update({ where: { id: c.id }, data: { instagramIgsid: null } });
    expect(await abrir()).toEqual({ segmento: "frio" });
    const j = await db.jornadaConviteApp.findUniqueOrThrow({ where: { conversaId: c.id } });
    expect(j.token).toMatch(/^rott_[0-9a-f]{32}$/);
    const where = { token: j.token };
    const mudarEnvio = (data: Parameters<typeof db.campanhaEnvio.update>[0]["data"]) =>
      db.campanhaEnvio.update({ where, data });
    await mudarEnvio({ status: "PULADO", mensagemId: null });
    expect(await roletaComEnvioReservado(j.token)).toBe(true);
    expect(await landingDaCampanha(j.token)).toBeNull();
    await expect(jogarPelaCampanha(j.token)).rejects.toMatchObject({ status: 404 });
    const outra = await db.campanha.create({ data: {
      nome: "Outra campanha pausada", segmentos: [], mensagem: "{link}", limiteDiario: 1, jogoId: jogo.id, status: "PAUSADA",
    } });
    await mudarEnvio({ campanhaId: outra.id });
    expect(await roletaComEnvioReservado(j.token)).toBe(false);
    await mudarEnvio({ campanhaId, status: "ENVIADO", mensagemId: j.linkId, aberturaIniciadaEm: new Date() });
    expect(await landingDaCampanha(j.token)).toBeNull();
    await expect(jogarPelaCampanha(j.token)).rejects.toMatchObject({ status: 404 });
    await mudarEnvio({ aberturaIniciadaEm: null, enviadoEm: new Date(0) });
    expect(await landingDaCampanha(j.token)).toMatchObject({ jogo: { vencido: true } });
    await expect(jogarPelaCampanha(j.token)).rejects.toMatchObject({ status: 410 });
    await mudarEnvio({ enviadoEm: new Date() });
    const criadoEm = new Date();
    criadoEm.setUTCHours(23, 0, 0, 0);
    const wamid = randomUUID();
    await db.mensagem.update({ where: { id: j.linkId! }, data: { criadoEm, wamid } });
    await registrarStatus([{ wamid, status: "LIDA", quando: +criadoEm + 1000, erro: null }]);
    const prazo = +criadoEm + 1000 + 3_600_000;
    const rodar = (t: number) => rodarRetomadas(t, "America/Sao_Paulo", [cliente.id]);
    await mudarEnvio({ enviadoEm: new Date(0) });
    expect(await rodar(prazo)).toBe(0);
    expect((await db.jornadaConviteApp.findUniqueOrThrow({ where: { conversaId: c.id } })).proximaEm).toBeNull();
    await mudarEnvio({ enviadoEm: new Date() });
    await db.jornadaConviteApp.update({ where: { conversaId: c.id }, data: { proximaEm: new Date(prazo) } });
    expect(await rodar(prazo - 1)).toBe(0);
    for (const invalido of ["campanha", "lote", "status", "tipo"] as const) {
      if (invalido === "campanha") await mudarEnvio({ campanhaId: outra.id });
      if (invalido === "lote") await mudarEnvio({ lote: 1 });
      if (invalido === "status") await db.campanha.update({ where: { id: campanhaId }, data: { status: "ATIVA" } });
      if (invalido === "tipo") await db.jogo.update({ where: { id: jogo.id }, data: { tipo: "CAIXA" } });
      expect(await rodar(prazo)).toBe(0);
      expect((await landingDaCampanha(j.token))?.jogo?.ativo).toBeFalsy();
      await expect(jogarPelaCampanha(j.token, { ip: null })).rejects.toThrow();
      expect(await db.fichaJogo.count({ where: { clienteId: cliente.id } })).toBe(0);
      await mudarEnvio({ lote: 0, campanhaId });
      await db.campanha.update({ where: { id: campanhaId }, data: { status: "PAUSADA" } });
      await db.jogo.update({ where: { id: jogo.id }, data: { tipo: "ROLETA" } });
    }
    expect(await rodar(prazo)).toBe(1);
    expect(await rodar(prazo + 2 * 86_400_000)).toBe(0);
    expect(await landingDaCampanha(j.token)).toMatchObject({ jogo: { ativo: true } });
    const normal = "rotf_" + randomUUID().replaceAll("-", "");
    await db.campanhaEnvio.update({ where, data: { token: normal } });
    await expect(jogarPelaCampanha(normal, { ip: null })).rejects.toThrow();
    expect(await db.jogada.count({ where: { clienteId: cliente.id } })).toBe(0);
    await db.campanhaEnvio.update({ where: { token: normal }, data: { token: j.token } });
    const primeira = await jogarPelaCampanha(j.token, { ip: null });
    expect(primeira.jogada.premios).toHaveLength(1);
    expect(await jogarPelaCampanha(j.token)).toEqual({ jaJogou: true, jogada: primeira.jogada });
    await mudarEnvio({ lote: 1 });
    await expect(jogarPelaCampanha(j.token)).rejects.toThrow();
    // Uma queda após gravar a jogada pode deixar pendente a associação ao envio.
    await mudarEnvio({ token: normal, campanhaId: outra.id, jogadaId: null });
    expect((await jogarPelaCampanha(normal, { ip: null })).jogada.id).toBe(primeira.jogada.id);
    expect(await db.jogada.count({ where: { clienteId: cliente.id } })).toBe(1);
  });

  it("reabre o teste do dono com outro link e mantém a jogada anterior", async () => {
    const telefone = "55479" + randomInt(10000000, 99999999);
    const cliente = await db.cliente.create({ data: { nome: "Cliente sintético", telefone, aceitaMensagens: true } });
    const conversa = await obterConversa(telefone);
    const dono = await db.usuario.create({ data: { nome: "Dono sintético", telefone, papel: "DONO" } });
    const jogo = await prepararRoleta();
    const abrir = () => iniciarConviteApp(conversa.id, dono.id, false, true);

    await abrir();
    const primeiro = await db.jornadaConviteApp.findUniqueOrThrow({ where: { conversaId: conversa.id } });
    const { jogada: jogadaAnterior } = await jogarPelaCampanha(primeiro.token, { ip: null });
    await db.jornadaConviteApp.update({ where: { conversaId: conversa.id }, data: { proximaEm: null, parouEm: new Date() } });

    await abrir();
    const segundo = await db.jornadaConviteApp.findUniqueOrThrow({ where: { conversaId: conversa.id } });
    expect(segundo.token).not.toBe(primeiro.token);
    const where = { token: segundo.token };
    const envio = await db.campanhaEnvio.findUniqueOrThrow({ where, include: { campanha: true } });
    expect(envio).toMatchObject({
      clienteId: cliente.id, lote: 0, status: "ENVIADO", jogadaId: null,
      campanha: { id: campanhaId + "-" + segundo.token.slice(5), jogoId: jogo.id, segmentos: [], status: "PAUSADA" },
    });
    expect(await jogarPelaCampanha(primeiro.token, { ip: null })).toMatchObject({ jogada: { id: jogadaAnterior.id }, jaJogou: true });

    await db.campanhaEnvio.update({ where, data: { status: "PULADO", mensagemId: null } });
    expect(await roletaComEnvioReservado(segundo.token)).toBe(true);
    const trocado = "rott_" + randomUUID().replaceAll("-", "");
    await db.campanhaEnvio.update({ where, data: { token: trocado } });
    expect(await roletaComEnvioReservado(trocado)).toBe(false);
    await db.campanhaEnvio.update({ where: { token: trocado }, data: { status: "ENVIADO", mensagemId: segundo.linkId, enviadoEm: new Date() } });
    expect(await landingDaCampanha(trocado)).toBeNull();
    await expect(jogarPelaCampanha(trocado, { ip: null })).rejects.toMatchObject({ status: 404 });

    await db.campanhaEnvio.update({ where: { token: trocado }, data: { token: segundo.token } });
    expect(await landingDaCampanha(segundo.token)).toMatchObject({ jogo: { ativo: true, jogada: null } });
    const { jogada: novaJogada } = await jogarPelaCampanha(segundo.token, { ip: null });
    expect(novaJogada.id).not.toBe(jogadaAnterior.id);
    expect(await db.jogada.count({ where: { clienteId: cliente.id } })).toBe(2);
  });

  it("revalida a campanha depois de obter a trava de jogadas do cliente", async () => {
    const telefone = "55479" + randomInt(10000000, 99999999);
    const cliente = await db.cliente.create({ data: { nome: "Concorrência sintética", telefone } });
    await prepararRoleta();
    const token = "rott_" + randomUUID().replaceAll("-", "");
    await db.campanhaEnvio.create({ data: { token, campanhaId, clienteId: cliente.id, lote: 0, status: "ENVIADO", enviadoEm: new Date() } });
    let resultado!: Promise<PromiseSettledResult<Awaited<ReturnType<typeof jogarPelaCampanha>>>[]>;
    await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`jogos:${cliente.id}`}))`;
      resultado = Promise.allSettled([jogarPelaCampanha(token, { ip: null })]);
      // A mudança de status acontece depois da consulta inicial do giro e antes de ele obter a trava.
      await expect.poll(async () => {
        const [estado] = await tx.$queryRaw<{ aguardando: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND locktype = 'advisory'
            AND pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS aguardando`;
        return estado.aguardando;
      }, { timeout: 3000 }).toBe(true);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`campanha:${campanhaId}`}))`;
      await tx.campanha.update({ where: { id: campanhaId }, data: { status: "ATIVA" } });
    }, { timeout: 8000 });
    expect(await resultado).toMatchObject([{ status: "rejected", reason: { status: 404 } }]);
    expect(await db.jogada.count({ where: { clienteId: cliente.id } })).toBe(0);
    expect(await db.fichaJogo.count({ where: { clienteId: cliente.id } })).toBe(0);
  });

  it("compartilha o vale raro executável com frio e teste dedicado mesmo quando a divulgação pública está desligada", async () => {
    vi.stubEnv("ROLETA_DIVULGACAO_ATIVA", "false");
    const comum = { tipo: "BRINDE" as const, cor: "#000000" };
    const jogo = await db.jogo.create({ data: {
      id: randomUUID(), nome: "Roleta Black — Frio (rascunho)", tipo: "ROLETA", ativo: false, limitePorPessoaMes: 1,
      premios: { create: [
        { ...comum, rotulo: "Sobrancelha", chanceBps: 2000, ordem: 0 },
        { ...comum, rotulo: "Hidratação", chanceBps: 7000, ordem: 2 },
        { ...comum, rotulo: "Corte grátis", chanceBps: 1000, ordem: 3 },
      ] },
    } });
    await db.jogoPremio.upsert({ where: { id: PREMIO_ASSINATURA_DIVULGACAO },
      create: { ...comum, id: PREMIO_ASSINATURA_DIVULGACAO, jogoId: jogo.id, rotulo: "Registro interno", ativo: false, chanceBps: 0, estoque: 0 },
      update: { jogoId: jogo.id, ativo: false, chanceBps: 0, estoque: 0 },
    });
    await db.plano.upsert({ where: { id: PLANO_ASSINATURA_DIVULGACAO },
      create: { id: PLANO_ASSINATURA_DIVULGACAO, nome: "Plano de Corte", precoCentavos: 11800 }, update: { ativo: true },
    });
    const frio = idModeloSegmento("frio");
    const muitoFrio = idModeloSegmento("muitoFrio");
    for (const id of [frio, muitoFrio, campanhaId]) {
      await db.campanha.upsert({ where: { id }, update: { jogoId: jogo.id, status: "PAUSADA" }, create: {
        id, nome: "Roleta de teste", segmentos: [], mensagem: "{link}", limiteDiario: 1, jogoId: jogo.id, status: "PAUSADA",
      } });
    }
    const cliente = await db.cliente.create({ data: { nome: "Cliente sintético", telefone: randomUUID() } });
    const clienteDoFrio = await db.cliente.create({ data: { nome: "Cliente sintético do frio", telefone: randomUUID() } });
    const tokenDeTeste = "rott_" + randomUUID().replaceAll("-", "");
    const tokenDoFrio = randomUUID().replaceAll("-", "").slice(0, 16);
    const tokenMuitoFrio = "rotm_" + randomUUID().replaceAll("-", "");
    for (const [id, token, clienteId] of [[campanhaId, tokenDeTeste, cliente.id], [frio, tokenDoFrio, clienteDoFrio.id], [muitoFrio, tokenMuitoFrio, cliente.id]]) {
      await db.campanhaEnvio.create({ data: { token, campanhaId: id, clienteId, lote: 0, status: "ENVIADO", enviadoEm: new Date() } });
    }

    const vitrine = (await landingDaCampanha(tokenDeTeste))?.jogo;
    expect(vitrine).toMatchObject({ nome: "Roleta Black", roletaBlack: true, ativo: true });
    expect(vitrine?.vitrine.map(p => [p.rotulo, p.chanceBps])).toEqual([
      ["Sobrancelha", 1999.8], ["1 mês de assinatura grátis", 1], ["Hidratação", 6999.3], ["Corte grátis", 999.9],
    ]);
    expect((await landingDaCampanha(tokenDoFrio))?.jogo).toMatchObject({ nome: "Roleta Black", ativo: false, vitrine: vitrine!.vitrine });
    expect((await landingDaCampanha(tokenMuitoFrio))?.jogo?.vitrine).toHaveLength(3);
    await expect(jogarPelaCampanha(tokenDoFrio, { ip: null })).rejects.toMatchObject({ codigo: "desligado", message: /Roleta Black está/ });
    await db.plano.update({ where: { id: PLANO_ASSINATURA_DIVULGACAO }, data: { ativo: false } });
    expect((await landingDaCampanha(tokenDeTeste))?.jogo?.vitrine).toHaveLength(3);
    await db.plano.update({ where: { id: PLANO_ASSINATURA_DIVULGACAO }, data: { ativo: true } });

    await db.jogo.update({ where: { id: jogo.id }, data: { ativo: true } });
    vi.mocked(randomInt).mockImplementationOnce((() => 19_998_000) as typeof randomInt);
    const giroDoFrio = await jogarPelaCampanha(tokenDoFrio, { ip: null });
    expect(giroDoFrio.jogada.premios[0].rotulo).toBe("1 mês de assinatura grátis");
    await db.jogo.update({ where: { id: jogo.id }, data: { ativo: false } });

    vi.mocked(randomInt).mockImplementationOnce((() => 19_998_000) as typeof randomInt);
    const [giro, repeticao] = await Promise.all([jogarPelaCampanha(tokenDeTeste, { ip: null }), jogarPelaCampanha(tokenDeTeste, { ip: null })]);
    expect(repeticao.jogada.id).toBe(giro.jogada.id);
    expect(await db.jogada.count({ where: { clienteId: cliente.id } })).toBe(1);
    expect(giro.jogada.resultado).toMatchObject({ tipo: "ROLETA", indice: 1 });
    const premio = giro.jogada.premios[0];
    expect(premio).toMatchObject({ rotulo: "1 mês de assinatura grátis", tipo: "BRINDE", status: "DISPONIVEL" });
    expect(await db.jogoPremio.findUniqueOrThrow({ where: { id: PREMIO_ASSINATURA_DIVULGACAO } })).toMatchObject({ ativo: false, chanceBps: 0, estoque: 0 });
    const dono = await db.usuario.create({ data: { telefone: randomUUID(), nome: "Dono sintético", papel: "DONO" } });
    const ator = { usuarioId: dono.id, papel: dono.papel, nome: dono.nome, barbeiroId: null, clienteId: null };
    await expect(validarPremio(ator, premio.id, { codigo: premio.codigo })).rejects.toMatchObject({ codigo: "premio_atendimento" });
    const barbeiro = await db.barbeiro.create({ data: { nome: "Barbeiro sintético", usuario: {
      create: { telefone: randomUUID(), nome: "Barbeiro sintético", papel: "BARBEIRO" },
    } } });
    const servico = await db.servico.create({ data: { nome: "Corte sintético", duracaoMin: 30, precoCentavos: 5000 } });
    const horario = await db.agendamento.create({ data: {
      clienteId: cliente.id, barbeiroId: barbeiro.id, servicoId: servico.id, status: "CHEGOU", origem: "PAINEL",
      inicio: new Date(), fim: new Date(Date.now() + 30 * 60_000), precoCentavos: 5000,
    } });
    await db.$transaction(tx => reservarPremio(tx, cliente.id, premio.id, horario));
    await validarPremio(ator, premio.id, { codigo: premio.codigo });
    expect(await db.premioGanho.findUniqueOrThrow({ where: { id: premio.id } })).toMatchObject({ status: "UTILIZADO" });
  });
});

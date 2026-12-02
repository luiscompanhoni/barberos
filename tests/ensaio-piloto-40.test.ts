import { randomInt, randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as visita } from "@/app/api/convite-app/visita/route";
import { receberMensagem } from "@/lib/bot/processar";
import { landingDaCampanha } from "@/lib/campanhas/link";
import { idModeloSegmento } from "@/lib/campanhas/modelos-segmento";
import { aberturaDaJornada, type SegmentoLeonel } from "@/lib/convites/jornada-leonel";
import { destinoDaJornada } from "@/lib/convites/link";
import { db } from "@/lib/db";
import { PLANO_ASSINATURA_DIVULGACAO, PREMIO_ASSINATURA_DIVULGACAO } from "@/lib/jogos/assinatura-divulgacao";
import { jogarPelaCampanha } from "@/lib/jogos/motor";
import { iniciarConviteApp } from "@/lib/whatsapp/convite-app";

vi.mock("@/lib/auth/sessao", async original => ({
  ...await original<typeof import("@/lib/auth/sessao")>(), sessaoAtual: async () => null,
}));

const site = "https://black.exemplo.test";
const casos: [SegmentoLeonel, number][] = [["quente", 12], ["morno", 45], ["frio", 115], ["muitoFrio", 245]];
const primeiroNumero = randomInt(10_000_000, 90_000_000);
const telefone = (ordem: number) => "55119" + String(primeiroNumero + ordem);
const ambiente = process.env.TESTE_PILOTO_40_LOCAL === "1";

afterAll(async () => { vi.unstubAllEnvs(); await db.$disconnect(); });

it.skipIf(!ambiente)("passa 10 contatos sintéticos por cada roteiro e registra o link no funil", async () => {
  const conexao = new URL(process.env.DATABASE_URL ?? "");
  expect(["127.0.0.1", "localhost"]).toContain(conexao.hostname);
  expect(conexao.pathname).toMatch(/^\/leonel_piloto_\w+_teste$/);
  for (const [k, v] of Object.entries({
    SITE_URL: site, AMBIENTE: "homologacao", WHATSAPP_PROVIDER: "simulador", WHATSAPP_ATENDIMENTO_IA_PAGA: "false",
    WHATSAPP_ATENDIMENTO_APOS_PILOTO: "true", WHATSAPP_ENVIOS_BLOQUEADOS: "false", WHATSAPP_ATENDIMENTO_TESTE_EQUIPE: "false",
    WHATSAPP_PILOTO_ENTREVISTAS_HABILITADO: "false", WHATSAPP_SOMENTE_ATENDIMENTO: "false", BARBEROS_QUARENTENA_RESTAURACAO: "false",
  })) vi.stubEnv(k, v);

  const dono = await db.usuario.create({ data: { telefone: randomUUID(), nome: "Dono teste", papel: "DONO" } });
  const equipe = await db.usuario.create({ data: { telefone: randomUUID(), nome: "Barbeiro teste", papel: "BARBEIRO" } });
  const barbeiro = await db.barbeiro.create({ data: { nome: "Barbeiro teste", usuarioId: equipe.id } });
  const servico = await db.servico.create({ data: { nome: "Corte teste", duracaoMin: 30, precoCentavos: 6000 } });
  await db.configuracao.upsert({ where: { id: 1 }, create: { id: 1, botAtivo: true }, update: { botAtivo: true } });
  const jogo = await db.jogo.create({ data: {
    id: randomUUID(), nome: "Roleta dos frios", tipo: "ROLETA", ativo: true, limitePorPessoaMes: 1,
    premios: { create: [
      { tipo: "BRINDE", rotulo: "Hidratação", chanceBps: 7000, cor: "#000000" },
      { tipo: "BRINDE", rotulo: "Sobrancelha", chanceBps: 2000, cor: "#000000" },
      { tipo: "BRINDE", rotulo: "Corte grátis", chanceBps: 1000, cor: "#000000" },
    ] },
  } });
  await db.plano.upsert({ where: { id: PLANO_ASSINATURA_DIVULGACAO }, create: {
    id: PLANO_ASSINATURA_DIVULGACAO, nome: "Plano de Corte", precoCentavos: 11800,
  }, update: { ativo: true } });
  await db.jogoPremio.upsert({ where: { id: PREMIO_ASSINATURA_DIVULGACAO }, create: {
    id: PREMIO_ASSINATURA_DIVULGACAO, jogoId: jogo.id, rotulo: "Vale da campanha", tipo: "BRINDE", ativo: false, chanceBps: 0, estoque: 0, cor: "#000000",
  }, update: { jogoId: jogo.id, ativo: false, chanceBps: 0, estoque: 0 } });

  for (const [segmento] of casos.slice(2)) {
    const id = idModeloSegmento(segmento);
    await db.campanha.upsert({ where: { id }, create: { id, nome: "Campanha em ensaio", status: "PAUSADA",
      segmentos: [segmento], mensagem: "{link}", limiteDiario: 10, jogoId: jogo.id }, update: { status: "PAUSADA", jogoId: jogo.id } });
  }
  const vistos = new Set<string>();
  const contadores: Record<string, { baloes: number; links: number; giros: number }> = {};
  const inicioVisitas = Date.now();
  for (const [grupo, [segmento, dias]] of casos.entries()) {
    const contagem = contadores[segmento] = { baloes: 0, links: 0, giros: 0 };
    for (let ordem = 0; ordem < 10; ordem++) {
      const t = telefone(grupo * 10 + ordem + 1);
      const nome = "Cliente Teste";
      const cliente = await db.cliente.create({ data: { nome, telefone: t, aceitaMensagens: true } });
      const conversa = await db.conversa.create({ data: { clienteId: cliente.id, telefone: t } });
      const inicio = new Date(inicioVisitas - dias * 86_400_000 + ordem * 3_600_000);
      await db.agendamento.create({ data: { clienteId: cliente.id, barbeiroId: barbeiro.id, servicoId: servico.id,
        inicio, fim: new Date(+inicio + 30 * 60_000), status: "CONCLUIDO", origem: "SITE", precoCentavos: 6000 } });
      expect(await iniciarConviteApp(conversa.id, dono.id, true)).toEqual({ segmento });
      const jornada = () => db.jornadaConviteApp.findUniqueOrThrow({ where: { conversaId: conversa.id } });
      const falas = async () => (await db.mensagem.findMany({ where: { conversaId: conversa.id, autor: "BOT" },
        orderBy: [{ criadoEm: "asc" }, { id: "asc" }] })).map(m => { expect(m.erro).toBeNull(); return m.texto; });
      const { token } = await jornada();
      expect(vistos.has(token)).toBe(false); vistos.add(token);
      const url = destinoDaJornada(token);
      const abertura = aberturaDaJornada(segmento, nome, url);
      expect(await falas()).toEqual(abertura);
      expect(abertura).toHaveLength(3);
      if (segmento === "quente") {
        expect((await jornada()).linkId).toBeNull();
        expect(abertura.every(texto => !texto.includes("https://"))).toBe(true);
        const resposta = { telefone: t, texto: "Pode mandar", wamid: randomUUID() };
        await receberMensagem(resposta);
        await receberMensagem(resposta);
        expect(await falas()).toEqual([...abertura, url]);
      } else {
        expect(abertura[2]).toBe(url);
      }
      expect((await jornada()).linkId).toBeTruthy();
      contagem.baloes += (await falas()).length;
      const evento = await visita(new NextRequest(site + "/api/convite-app/visita", { method: "POST",
        headers: { origin: site, "content-type": "application/json" }, body: JSON.stringify({ evento: "clique", token }) }));
      expect(evento.status).toBe(204);
      expect((await jornada()).clicouEm).toEqual(expect.any(Date));
      contagem.links++;
      if (segmento === "frio" || segmento === "muitoFrio") {
        const jogoDaCampanha = (await landingDaCampanha(token))?.jogo;
        expect(jogoDaCampanha).toMatchObject({ nome: "Roleta Black", ativo: true });
        expect(jogoDaCampanha?.vitrine).toHaveLength(segmento === "frio" ? 4 : 3);
        const ganhou = await jogarPelaCampanha(token, { ip: null });
        expect(ganhou.jogada.premios).toHaveLength(1);
        expect((await jogarPelaCampanha(token, { ip: null })).jogada.id).toBe(ganhou.jogada.id);
        contagem.giros++;
      } else {
        expect(new URL(url).pathname).toBe("/c/entrar");
        expect(new URL(url).searchParams.get("convite")).toBe(token);
      }
    }
  }
  expect(vistos.size).toBe(40);
  console.log(JSON.stringify(contadores));
}, 30000);

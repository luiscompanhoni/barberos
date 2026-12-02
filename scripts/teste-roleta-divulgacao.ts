import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { alterarStatus } from "@/lib/agenda/agendamentos";
import { dataLocal, instanteLocal } from "@/lib/agenda/tempo";
import { idModeloSegmento } from "@/lib/campanhas/modelos-segmento";
import { adicionarAvulso, abrirComanda } from "@/lib/comandas/servico";
import { usarSaldo } from "@/lib/crescimento/saldo";
import { db } from "@/lib/db";
import { PLANO_ASSINATURA_DIVULGACAO, PREMIO_ASSINATURA_DIVULGACAO } from "@/lib/jogos/assinatura-divulgacao";
import { assinarGiroDivulgacao, COOKIE_GIRO_DIVULGACAO } from "@/lib/jogos/divulgacao-giro";
import { relatorioDivulgacao } from "@/lib/jogos/divulgacao-relatorio";
import { centralDoCliente, jogar } from "@/lib/jogos/motor";
import { validarPremio } from "@/lib/jogos/premios";
import type { JogadaCliente } from "@/lib/jogos/tipos";

const base = "http://127.0.0.1:3491";
const banco = new URL(process.env.DATABASE_URL ?? "");
if (banco.hostname !== "127.0.0.1" || banco.pathname !== "/barberos_roleta_divulgacao_teste") {
  throw new Error("Use o banco local dedicado à campanha de teste.");
}

function navegador(giro?: string) {
  const cookies = new Map<string, string>();
  if (giro) cookies.set(COOKIE_GIRO_DIVULGACAO, `${COOKIE_GIRO_DIVULGACAO}=${giro}`);
  return async (caminho: string, body?: Record<string, unknown>, status?: number) => {
    const res = await fetch(base + caminho, {
      method: body ? "POST" : "GET",
      headers: { origin: base, cookie: [...cookies.values()].join("; "), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
    });
    for (const cookie of res.headers.getSetCookie()) {
      const par = cookie.split(";")[0];
      cookies.set(par.split("=")[0], par);
    }
    assert.ok(status === undefined ? res.ok : res.status === status, `${caminho}: ${res.status} ${(await res.clone().text()).slice(0, 450)}`);
    return res;
  };
}

const caminhoRadio = "/api/auth/roleta/estacao-alto-vale";
const caminhoBlack = "/api/auth/roleta/instagram-black";

function esperado({ resultado }: JogadaCliente) {
  assert.equal(resultado.tipo, "ROLETA");
  return resultado.fatias[resultado.indice].id;
}

async function confirmar(visitar: ReturnType<typeof navegador>, origem: string, nome: string, permiteAjuda: boolean) {
  const telefone = "5547" + randomInt(910000000, 990000000);
  const { codigoTeste } = await (await visitar(origem, { acao: "codigo", telefone })).json();
  assert.match(codigoTeste, /^\d{6}$/);
  const res = await visitar(origem, { acao: "confirmar", telefone, codigo: codigoTeste, nome, aceiteTermos: true, permiteAjuda });
  const jogada = await res.json() as JogadaCliente;
  return { cliente: await db.cliente.findUniqueOrThrow({ where: { telefone } }), jogada };
}

async function main() {
  const jogo = await db.jogo.upsert({
    where: { id: "roleta-divulgacao-teste" },
    create: { id: "roleta-divulgacao-teste", nome: "Roleta Black Teste", tipo: "ROLETA", ativo: false, limitePorPessoaMes: 1 },
    update: { ativo: false, limitePorPessoaMes: 1 },
  });
  const premioModelo = { tipo: "BRINDE" as const, jogoId: jogo.id, rotulo: "Brinde de teste", cor: "#bd9337", chanceBps: 10000 };
  await db.jogoPremio.upsert({ where: { id: "brinde-divulgacao-teste" }, create: { id: "brinde-divulgacao-teste", ...premioModelo }, update: premioModelo });
  const id = idModeloSegmento("frio");
  await db.campanha.upsert({
    where: { id }, create: { id, nome: "Frio", mensagem: "", limiteDiario: 10, jogoId: jogo.id, segmentos: ["frio"], status: "PAUSADA" },
    update: { jogoId: jogo.id, status: "PAUSADA" },
  });
  await db.plano.upsert({ where: { id: PLANO_ASSINATURA_DIVULGACAO },
    create: { id: PLANO_ASSINATURA_DIVULGACAO, nome: "Plano de Corte", precoCentavos: 11800 }, update: { ativo: true } });
  const assinatura = { ...premioModelo, rotulo: "Assinatura de corte grátis", chanceBps: 0, ativo: false, estoque: 0 };
  await db.jogoPremio.upsert({ where: { id: PREMIO_ASSINATURA_DIVULGACAO },
    create: { ...assinatura, id: PREMIO_ASSINATURA_DIVULGACAO }, update: assinatura });
  const comGiro = async (origem: "RADIO" | "BLACK", premioId = "brinde-divulgacao-teste") =>
    navegador(await assinarGiroDivulgacao({ id: randomUUID(), origem, jogoId: jogo.id, premioId, criadoEm: new Date().toISOString() }));
  const antesRadio = await relatorioDivulgacao("RADIO", 1);
  const antesBlack = await relatorioDivulgacao("BLACK", 1);
  const radio = await comGiro("RADIO");
  const black = await comGiro("BLACK");

  const pagina = await navegador()("/c/roleta/estacao-alto-vale");
  const html = await pagina.text();
  assert.ok(/<b>2<\/b>\s*giros disponíveis/.test(html.replaceAll("<!-- -->", "")), "A entrada deve mostrar dois giros.");
  await navegador()(caminhoRadio, { acao: "girar", extra: true }, 401);
  assert.match(html, /1 mês de assinatura grátis/);
  assert.match(html, /<tspan[^>]*>1 mês de<\/tspan><tspan[^>]*>assinatura grátis<\/tspan>/);
  assert.match(html, /As chances variam por prêmio\.(?:<!-- -->)? A assinatura do Plano de Corte é raríssima\./);
  assert.doesNotMatch(html, /1 em 10 mil|0,01%|A fatia da assinatura é ilustrativa/);
  assert.match(await (await black("/c/roleta/instagram-black")).text(), /Retirar meu prêmio/);
  await radio(caminhoRadio, { acao: "visita" });
  await radio(caminhoRadio, { acao: "visita" });
  const previa = await (await radio(caminhoRadio, { acao: "girar" })).json() as JogadaCliente;
  assert.equal(previa.premios.length, 0);
  assert.equal(previa.vitoria, true);
  assert.equal(previa.resultado.tipo, "ROLETA");
  assert.equal(previa.resultado.fatias[previa.resultado.indice].id, "brinde-divulgacao-teste");
  const fatiaRara = previa.resultado.fatias.find(f => f.id === PREMIO_ASSINATURA_DIVULGACAO);
  assert.equal(fatiaRara?.rarissimo, true);
  assert.equal(fatiaRara!.peso! * 10_000, previa.resultado.fatias.reduce((soma, f) => soma + f.peso!, 0));
  const repeticao = await (await radio(caminhoBlack, { acao: "girar" })).json() as JogadaCliente;
  assert.equal(previa.id, repeticao.id);
  assert.match(await (await radio("/c/roleta/estacao-alto-vale")).text(), /Retirar meu prêmio/);
  const gravacao = await radio("/c/roleta/estacao-alto-vale?modo=gravacao");
  const htmlGravacao = (await gravacao.text()).replaceAll("<!-- -->", "");
  assert.ok(/<b>2<\/b>\s*giros disponíveis/.test(htmlGravacao), "A gravação deve abrir como um celular novo.");
  assert.ok(!htmlGravacao.includes("Retirar meu prêmio") && !htmlGravacao.includes("WhatsApp com DDD"), "A gravação deve começar na roda, sem cadastro.");
  assert.equal(gravacao.headers.getSetCookie().length, 0);
  assert.match(await (await radio("/c/roleta/estacao-alto-vale")).text(), /Retirar meu prêmio/);
  const { cliente, jogada } = await confirmar(radio, caminhoBlack, "Cliente Rádio Teste", true);
  assert.equal(cliente.nome, "Cliente Rádio Teste");
  assert.ok(!(await centralDoCliente(cliente.id)).jogos.some(j => j.id === jogo.id));
  await assert.rejects(jogar(cliente.id, jogo.id, `central:${cliente.id}`, { estreia: false }), { codigo: "desligado" });

  const retirada = await (await radio(caminhoBlack, { acao: "retirar", permiteAjuda: false })).json() as JogadaCliente;
  assert.equal(esperado(previa), esperado(jogada));
  assert.deepEqual(jogada.resultado, previa.resultado);
  assert.equal(jogada.id, retirada.id);
  assert.equal(jogada.jogoId, jogo.id);
  assert.equal((await db.campanha.findUniqueOrThrow({ where: { id } })).status, "PAUSADA");
  assert.equal((await db.jogo.findUniqueOrThrow({ where: { id: jogo.id } })).ativo, false);
  assert.equal(jogada.premios.length, 1);
  assert.equal((await db.divulgacaoRoleta.findUniqueOrThrow({ where: { clienteId: cliente.id } })).origem, "RADIO");

  const premio = jogada.premios[0];
  const agenda = `/c/agendar?roleta=divulgacao&premio=${premio.id}`;
  await radio(agenda);
  const painelAgenda = await relatorioDivulgacao("RADIO", 1);
  assert.equal(painelAgenda.linhas.find(l => l.clienteId === cliente.id)?.etapa, "Abriu a agenda e ainda não marcou");

  const dono = await db.usuario.findFirstOrThrow({ where: { papel: "DONO" } });
  const ator = { usuarioId: dono.id, papel: dono.papel, nome: dono.nome, clienteId: null, barbeiroId: null };
  await assert.rejects(validarPremio(ator, premio.id, { codigo: premio.codigo }), { codigo: "premio_atendimento" });
  const barbeiro = await db.barbeiro.findFirstOrThrow({ where: { nome: "Joao" } });
  const servico = await db.servico.findFirstOrThrow({ where: { nome: "Corte" } });
  const fuso = "America/Sao_Paulo";
  let dia = dataLocal(Date.now() + 2 * 86_400_000, fuso);
  const horas = [540, 600, 780, 840, 960, 1020];
  let inicio: Date | undefined;
  for (let tentativa = 0; tentativa < 14 && !inicio; tentativa++) {
    if ([2, 3, 4, 5, 6].includes(new Date(dia + "T12:00:00Z").getUTCDay())) {
      const ocupados = await db.agendamento.findMany({ where: { barbeiroId: barbeiro.id, inicio: { gte: new Date(dia + "T00:00:00Z") } } });
      inicio = horas.map(minuto => new Date(instanteLocal(dia, minuto, fuso)))
        .find(hora => !ocupados.some(a => +a.inicio < +hora + 90 * 60_000 && a.fim > hora));
    }
    dia = dataLocal(Date.parse(dia + "T15:00:00Z") + 86_400_000, fuso);
  }
  assert.ok(inicio);
  const { id: horarioId } = await (await radio("/api/cliente/agendamentos", {
    barbeiroId: barbeiro.id, servicoId: servico.id, inicio: inicio.toISOString(), duracaoEsperadaMin: 30, premioId: premio.id,
  })).json();
  await assert.rejects(validarPremio(ator, premio.id, { codigo: premio.codigo }), { codigo: "premio_atendimento" });
  await alterarStatus(horarioId, "CHEGOU", ator);
  await validarPremio(ator, premio.id, { codigo: premio.codigo });

  await db.jogoPremio.update({
    where: { id: "brinde-divulgacao-teste" }, data: { tipo: "CREDITO", rotulo: "Crédito de teste", valorCentavos: 1500 },
  });
  await black(caminhoBlack, { acao: "visita" });
  await black(caminhoBlack, { acao: "girar" });
  const { cliente: clienteBlack, jogada: giroBlack } = await confirmar(black, caminhoBlack, "Cliente Black Teste", false);
  assert.equal(giroBlack.premios[0]?.tipo, "CREDITO");
  const antes = await db.divulgacaoRoleta.findUniqueOrThrow({ where: { clienteId: clienteBlack.id } });
  assert.equal(antes.permiteAjuda, false);

  const comandaAvulsa = await abrirComanda(ator, { clienteId: clienteBlack.id });
  await adicionarAvulso(ator, comandaAvulsa.id, "Produto de teste", 3000, 1);
  await assert.rejects(usarSaldo(ator, comandaAvulsa.id), /não tem saldo/i);
  const horarioBlack = await (await black("/api/cliente/agendamentos", {
    barbeiroId: barbeiro.id, servicoId: servico.id, inicio: new Date(+inicio + 30 * 60_000).toISOString(), duracaoEsperadaMin: 30,
  })).json();
  const comandaAtendimento = await abrirComanda(ator, { agendamentoId: horarioBlack.id });
  await assert.rejects(usarSaldo(ator, comandaAtendimento.id), /não tem saldo/i);
  await alterarStatus(horarioBlack.id, "CHEGOU", ator);
  assert.equal((await usarSaldo(ator, comandaAtendimento.id)).usadoCentavos, 1500);

  const gestao = navegador();
  const { codigoTeste: codigoDono } = await (await gestao("/api/auth/codigo", { telefone: dono.telefone, area: "equipe" })).json();
  await gestao("/api/auth/entrar", { telefone: dono.telefone, area: "equipe", codigo: codigoDono });
  assert.match(await (await gestao("/conversas/roleta?origem=RADIO")).text(), /Novos que compareceram/);
  assert.match(await (await gestao("/conversas/roleta?origem=BLACK")).text(), /Instagram da Black/);

  const depoisRadio = await relatorioDivulgacao("RADIO", 1);
  const depoisBlack = await relatorioDivulgacao("BLACK", 1);
  assert.equal(depoisRadio.visitas - antesRadio.visitas, 1);
  assert.equal(depoisRadio.participantes - antesRadio.participantes, 1);
  assert.equal(depoisRadio.giros - antesRadio.giros, 1);
  assert.equal(depoisRadio.reservas - antesRadio.reservas, 1);
  assert.equal(depoisRadio.presencas - antesRadio.presencas, 1);
  assert.equal(depoisRadio.novos - antesRadio.novos, 1);
  assert.equal(depoisRadio.resgates - antesRadio.resgates, 1);
  assert.equal(depoisBlack.giros - antesBlack.giros, 1);
  assert.equal(depoisBlack.presencas - antesBlack.presencas, 1);
  assert.equal(depoisBlack.resgates - antesBlack.resgates, 1);
  const vencedor = await comGiro("BLACK", PREMIO_ASSINATURA_DIVULGACAO);
  const ganho = await (await vencedor(caminhoBlack, { acao: "girar" })).json() as JogadaCliente;
  assert.equal(esperado(ganho), PREMIO_ASSINATURA_DIVULGACAO);
  const { jogada: premioRaro } = await confirmar(vencedor, caminhoBlack, "Vencedor do Plano de Corte", false);
  assert.equal(esperado(premioRaro), PREMIO_ASSINATURA_DIVULGACAO);
  assert.equal(premioRaro.premios[0]?.rotulo, "1 mês de assinatura grátis");
  assert.equal((await db.premioGanho.findUniqueOrThrow({ where: { id: premioRaro.premios[0].id } })).premioId, PREMIO_ASSINATURA_DIVULGACAO);
  const brindeOriginal = await db.jogoPremio.findUniqueOrThrow({ where: { id: PREMIO_ASSINATURA_DIVULGACAO } });
  assert.equal(brindeOriginal.ativo, false);
  assert.equal(brindeOriginal.estoque, 0);

  await db.jogoPremio.update({ where: { id: "brinde-divulgacao-teste" }, data: premioModelo });
  const depoisPrimeiro = await (await radio("/c/roleta/instagram-black")).text();
  assert.ok(/<b>1<\/b>\s*giro disponível/.test(depoisPrimeiro.replaceAll("<!-- -->", "")), "Deve sobrar um giro ao trocar de link.");
  const [extra, repetido] = await Promise.all([caminhoBlack, caminhoRadio].map(async (caminho) =>
    await (await radio(caminho, { acao: "girar", extra: true })).json() as JogadaCliente));
  assert.notEqual(extra.id, jogada.id);
  assert.equal(repetido.id, extra.id);
  assert.equal(extra.premios.length, 1);
  await assert.rejects(validarPremio(ator, extra.premios[0].id, { codigo: extra.premios[0].codigo }), { codigo: "premio_atendimento" });
  assert.equal((await (await radio(caminhoRadio, { acao: "girar", extra: true })).json()).id, extra.id);
  const depoisExtra = await (await radio("/c/roleta/estacao-alto-vale")).text();
  assert.ok(/<b>0<\/b>\s*giros disponíveis/.test(depoisExtra.replaceAll("<!-- -->", "")), "O terceiro giro deve ficar indisponível.");
  assert.equal(await db.jogada.count({ where: { clienteId: cliente.id, jogoId: jogo.id } }), 2);
  assert.equal((await db.divulgacaoRoleta.findUniqueOrThrow({ where: { clienteId: cliente.id } })).origem, "RADIO");
  assert.equal((await relatorioDivulgacao("RADIO", 1)).giros - depoisRadio.giros, 1);
  assert.equal((await db.premioGanho.findUniqueOrThrow({ where: { id: premio.id } })).status, "UTILIZADO");
  const { id: horarioExtra } = await (await radio("/api/cliente/agendamentos", {
    barbeiroId: barbeiro.id, servicoId: servico.id,
    inicio: new Date(+inicio + 60 * 60_000).toISOString(), duracaoEsperadaMin: 30, premioId: extra.premios[0].id,
  })).json();
  await alterarStatus(horarioExtra, "CHEGOU", ator);
  await validarPremio(ator, extra.premios[0].id, { codigo: extra.premios[0].codigo });
  assert.equal((await relatorioDivulgacao("RADIO", 1)).presencas, depoisRadio.presencas);
  assert.equal((await relatorioDivulgacao("RADIO", 1)).resgates, depoisRadio.resgates);

  const giroIndividual = { acao: "girar_individual" };
  await navegador()(caminhoRadio, giroIndividual, 401);
  await black(caminhoBlack, giroIndividual, 401);
  const telefoneTitular = "5547" + randomInt(910000000, 990000000);
  await db.usuario.create({ data: { telefone: telefoneTitular, nome: "Dono da ficha individual", papel: "DONO", telefoneVerificadoEm: new Date() } });
  const clienteTitular = await db.cliente.create({ data: { telefone: telefoneTitular, nome: "Dono da ficha individual" } });
  const titular = navegador();
  const { codigoTeste: codigoTitular } = await (await titular("/api/auth/codigo", { telefone: telefoneTitular, area: "equipe" })).json();
  await titular("/api/auth/entrar", { telefone: telefoneTitular, area: "equipe", codigo: codigoTitular });
  await titular(caminhoRadio, giroIndividual, 409);
  const ficha = await db.fichaJogo.create({ data: { clienteId: clienteTitular.id, jogoId: jogo.id, origem: "MANUAL", referencia: "divulgacao:individual" } });
  const comPresente = await (await titular("/c/roleta/instagram-black")).text();
  assert.ok(/<b>1<\/b>\s*giro disponível/.test(comPresente.replaceAll("<!-- -->", "")), "A ficha deve aparecer na conta autorizada.");
  const gravacaoDoDono = await (await titular("/c/roleta/instagram-black?modo=gravacao")).text();
  assert.ok(!gravacaoDoDono.includes("Teu giro individual na Roleta Black"), "A gravação deve desconsiderar a sessão do painel.");
  const [individual, repeticaoIndividual] = await Promise.all([caminhoRadio, caminhoBlack].map(async caminho =>
    await (await titular(caminho, giroIndividual)).json() as JogadaCliente));
  assert.notEqual(individual.id, extra.id);
  assert.equal(repeticaoIndividual.id, individual.id);
  assert.equal((await db.fichaJogo.findUniqueOrThrow({ where: { id: ficha.id } })).jogadaId, individual.id);
  assert.equal(await db.jogada.count({ where: { clienteId: clienteTitular.id, jogoId: jogo.id } }), 1);
  assert.match(await (await titular("/c/roleta/estacao-alto-vale")).text(), new RegExp(individual.premios[0].codigo));
  await assert.rejects(validarPremio(ator, individual.premios[0].id, { codigo: individual.premios[0].codigo }), { codigo: "premio_atendimento" });
  assert.equal((await relatorioDivulgacao("RADIO", 1)).giros - depoisRadio.giros, 1);
  console.log("Dois giros públicos e giro individual do dono, repetição entre links, agendamento e resgate validados em PostgreSQL local.");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());

import { randomBytes } from "node:crypto";
import type { Jogada, Jogo, JogoPremio, PremioGanho, Prisma } from "@prisma/client";
import { auditar, origemDaRequisicao } from "@/lib/auditoria";
import { situacaoDoCliente } from "@/lib/assinaturas/servico";
import { envioComLinkLiberado, inicioDaValidadeDoLink } from "@/lib/campanhas/link-acesso";
import { ehJornadaComRoleta, permiteRoletaTeste, PREFIXO_TESTE_FRIO } from "@/lib/convites/link";
import { db } from "@/lib/db";
import { ErroNegocio, naoEncontrado } from "@/lib/erros";
import { comoGanhar, contarFichas, fichasLivres, sincronizarFichas } from "./fichas";
import { carregarEstreia, fichaDaEstreia, participaDaEstreia, JOGOS_ESTREIA } from "./estreia";
import { fatiasDoJogo, sortearResultado } from "./resultado-sorteio";
import { reais } from "@/lib/cliente-api";
import { TODOS_PADRAO } from "./padroes";
import { codigoDoPremio, comBonus, elegiveis, multiplicador } from "./regras";
import { fichaDoEnvio } from "./fichas-campanha";
import { campanhaDeHidratacao, chaveHidratacao, JOGO_HIDRATACAO, premioDaHidratacao } from "./hidratacao-campanha";
import { FICHA_INDIVIDUAL_DIVULGACAO, prepararJogadaDivulgacao, registrarJogadaDivulgacao, type JogarDivulgacao } from "./divulgacao-config";
import { confirmarSorteioDivulgacao } from "./assinatura-divulgacao";
import { campanhaDaRoletaDosFrios, mesmoJogoDaDivulgacao, revalidarEnvioDaRoleta, type RoletaDoConvite } from "./roleta-convite";
import { registrarGiroRoleta } from "./jornada-roleta";
import type { CentralJogos, JogadaCliente, JogoCliente, PremioCliente, ResultadoJogada } from "./tipos";

type Tx = Prisma.TransactionClient;
const DIA = 86_400_000;

/** Cria os jogos padrao que faltam (desligados). Idempotente. */
export async function garantirJogos() {
  const existentes = new Set((await db.jogo.findMany({ select: { id: true } })).map((j) => j.id));
  for (const p of TODOS_PADRAO.filter((j) => !existentes.has(j.id))) {
    const { premios, ...jogo } = p;
    await db.$transaction(async (tx) => {
      const criado = await tx.jogo.createMany({ data: [{ ...jogo, ativo: false }], skipDuplicates: true });
      if (criado.count) await tx.jogoPremio.createMany({ data: premios.map((x, ordem) => ({ ...x, jogoId: p.id, ordem })) });
    });
  }
}

export async function listarJogos() {
  await garantirJogos();
  return db.jogo.findMany({ orderBy: [{ ordem: "asc" }, { id: "asc" }] });
}

/** Jogo no ar agora: ligado e dentro do periodo. */
export function noAr(j: Pick<Jogo, "ativo" | "inicioEm" | "fimEm">, agora = new Date()) {
  return j.ativo && (!j.inicioEm || j.inicioEm <= agora) && (!j.fimEm || j.fimEm > agora);
}

const inicioDoMes = (agora = Date.now()) => {
  const d = new Date(agora - 3 * 3_600_000); // fuso de Brasilia
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 3));
};

const premiosDoJogo = (tx: Tx | typeof db, jogoId: string) =>
  tx.jogoPremio.findMany({ where: { jogoId, ativo: true }, orderBy: [{ ordem: "asc" }, { criadoEm: "asc" }] });

/** A vitrine segue o mesmo estoque, chance e limite mensal do sorteio. */
export async function premiosExibiveis(premios: JogoPremio[], tx: Tx = db) {
  if (!premios.length) return [];
  const saiu = await tx.premioGanho.groupBy({ by: ["premioId"], where: { premioId: { in: premios.map(p => p.id) }, criadoEm: { gte: inicioDoMes() } }, _count: true });
  return elegiveis(premios, new Map(saiu.map(p => [p.premioId!, p._count])));
}

export type OpcoesJogada = {
  /** Ficha especifica (presente da campanha). Sem ela, usa a ficha mais antiga do cliente. */
  fichaId?: string;
  /** Tipo da tentativa exibida na tela que originou a requisição. */
  estreia?: boolean;
  ip?: string | null;
  dispositivo?: string | null;
};

const CHAVE = /^[\w:-]{8,120}$/;
const semPremios = (nome: string) => new ErroNegocio(`${nome} está sem prêmios no momento. Volte mais tarde!`, 409, "sem_premios");

export async function jogar(clienteId: string, jogoId: string, chave: string, o: OpcoesJogada = {}): Promise<JogadaCliente> {
  if (jogoId === JOGO_HIDRATACAO || chave.startsWith("divulgacao-roleta:")) throw new ErroNegocio("Jogada inválida.", 400, "chave");
  return executarJogada(clienteId, jogoId, chave, o);
}

export function jogarPelaDivulgacao(clienteId: string, giro: JogarDivulgacao) {
  const chave = "bonus" in giro ? `${giro.bonus === "individual" ? "individual" : "extra"}:${clienteId}` : giro.id;
  return executarJogada(clienteId, giro.jogoId, `divulgacao-roleta:${chave}`, { estreia: false }, undefined, giro);
}

async function executarJogada(clienteId: string, jogoId: string, chave: string, o: OpcoesJogada, convite?: RoletaDoConvite, divulgacao?: JogarDivulgacao): Promise<JogadaCliente> {
  if (!CHAVE.test(chave)) throw new ErroNegocio("Jogada inválida. Atualize a página.", 400, "chave");
  const testeFrio = convite?.testeFrio ?? false;
  const ja = !convite && !divulgacao && await db.jogada.findUnique({ where: { chave }, include: { premios: { include: { agendamento: true } } } });
  if (ja) return repetida(ja, clienteId, jogoId, o.estreia);

  const sit = await situacaoDoCliente(clienteId);
  const origem = o.ip !== undefined ? { ip: o.ip ?? null, dispositivo: o.dispositivo ?? null } : await origemDaRequisicao();

  const jogada = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`jogos:${clienteId}`}))`;
    let validadeTeste: Date | undefined;
    if (convite) {
      const { envio, validadeDias } = await revalidarEnvioDaRoleta(tx, convite, clienteId, jogoId);
      if (testeFrio) validadeTeste = validadeDoPresente(envio, validadeDias);
    }
    // Outra requisicao com a mesma chave pode ter terminado enquanto esta esperava a trava.
    const dentro = await tx.jogada.findUnique({ where: { chave } });
    if (dentro) return dentro.id;
    // Uma conta tem uma única estreia por jogo. Abas antigas sem o marcador também retomam essa jogada.
    if (!testeFrio && !divulgacao && !o.fichaId && o.estreia !== false && participaDaEstreia(jogoId)) {
      const anterior = await tx.jogada.findFirst({ where: { clienteId, jogoId, origem: "ESTREIA" }, select: { id: true } });
      if (anterior) return anterior.id;
    }

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`jogos:sorteio:${jogoId}`}))`;
    const jogo = await tx.jogo.findUnique({ where: { id: jogoId } });
    if (!jogo) throw naoEncontrado("Jogo");
    const nomePublico = jogo.tipo === "ROLETA" && (convite || divulgacao) ? "Roleta Black" : jogo.nome;
    if (!divulgacao && !noAr(jogo) && !(testeFrio && jogo.tipo === "ROLETA"))
      throw new ErroNegocio(`${nomePublico} está fora do ar no momento.`, 409, "desligado");
    const mult = multiplicador(!!sit?.valida, jogo.bonusAssinantePct);
    let fichaId = o.fichaId;
    if (divulgacao) {
      const ficha = await prepararJogadaDivulgacao(tx, clienteId, chave, divulgacao, new Date(Date.now() + jogo.validadeDias * DIA));
      if (ficha.anterior) return ficha.anterior;
      fichaId = ficha.fichaId;
    } else if (convite && validadeTeste) {
      fichaId = await fichaDoEnvio(tx, jogoId, clienteId, convite.envioId, validadeTeste);
    }
    const cadastro = fichaId ? null : await carregarEstreia(tx, clienteId);
    const estreia = cadastro && !cadastro.concluidaEm ? cadastro : null;
    if (o.estreia !== undefined && o.estreia !== Boolean(estreia)) {
      throw new ErroNegocio("Essa tentativa não está disponível. Atualize a área de jogos.", 409, "sem_jogadas");
    }
    if (!estreia && jogo.soAssinante && !sit?.valida) throw new ErroNegocio(`${nomePublico} é exclusiva para assinantes em dia.`, 403, "so_assinante");
    let ficha;
    if (estreia) {
      ficha = await fichaDaEstreia(tx, estreia, jogo.id);
    } else if (fichaId) {
      ficha = await tx.fichaJogo.findFirst({ where: { id: fichaId, ...fichasLivres(clienteId, jogoId) } });
    } else {
      await sincronizarFichas(tx, clienteId, jogo, new Date(), cadastro);
      ficha = await tx.fichaJogo.findFirst({ where: fichasLivres(clienteId, jogoId), orderBy: [{ expiraEm: { sort: "asc", nulls: "last" } }, { criadoEm: "asc" }] });
    }
    if (!ficha) throw new ErroNegocio("Você não tem jogadas agora. Cada atendimento concluído libera mais! 💈", 409, "sem_jogadas");
    if (!estreia && !(divulgacao && "bonus" in divulgacao) && jogo.limitePorPessoaMes !== null) {
      const noMes = await tx.jogada.count({ where: { clienteId, jogoId, origem: { not: "ESTREIA" }, criadoEm: { gte: inicioDoMes() } } });
      if (noMes >= jogo.limitePorPessoaMes) throw new ErroNegocio(`Você já jogou ${nomePublico} o máximo deste mês. Volte no mês que vem!`, 409, "limite_mes");
    }

    const premios = await premiosDoJogo(tx, jogoId);
    const saiu = await tx.premioGanho.groupBy({ by: ["premioId"], where: { jogoId, criadoEm: { gte: inicioDoMes() }, premioId: { in: premios.map((p) => p.id) } }, _count: true });
    const noMes = new Map(saiu.map((s) => [s.premioId!, s._count]));
    const regra = estreia ? (estreia.jogoPremiadoId === jogoId ? "ganha" : "perde") : null;
    const hidratacao = jogoId === JOGO_HIDRATACAO;
    if (hidratacao && (jogo.tipo !== "ROLETA" || !convite || !campanhaDeHidratacao(convite.campanhaId) || !premioDaHidratacao(premios))) throw semPremios(nomePublico);
    const usaPremiosDaDivulgacao = !hidratacao && (divulgacao || (convite && await mesmoJogoDaDivulgacao(tx, convite.campanhaId, jogoId)));
    const sorteio = usaPremiosDaDivulgacao ? await confirmarSorteioDivulgacao(tx, jogo, premios, noMes, mult, divulgacao && !("bonus" in divulgacao) ? divulgacao.premioId : undefined)
      : sortearResultado(jogo, premios, noMes, regra, mult);
    // A primeira ação pode ser um clique direto: conserve a inscrição e a ficha se faltar estoque.
    if (!sorteio) {
      if (estreia) return { semPremiosEm: nomePublico };
      throw semPremios(nomePublico);
    }
    const { sorteados, estoque, resultado } = sorteio;
    const ganhos = sorteados.filter(p => p.tipo !== "NADA");
    const nova = await tx.jogada.create({
      data: {
        chave, jogoId, tipo: jogo.tipo, clienteId, origem: ficha.origem, multiplicador: mult, vitoria: ganhos.length > 0,
        resultado: resultado as unknown as Prisma.InputJsonValue, ip: origem.ip, dispositivo: origem.dispositivo,
      },
    });
    if (hidratacao && convite) await tx.campanhaEnvio.update({ where: { id: convite.envioId }, data: { jogadaId: nova.id } });
    await tx.fichaJogo.update({ where: { id: ficha.id }, data: { jogadaId: nova.id } });
    for (const p of ganhos) await entregar(tx, jogo, nova, p, mult, Boolean(divulgacao));
    if (divulgacao) await registrarJogadaDivulgacao(tx, clienteId, nova.id, divulgacao);
    if (estreia && estreia.usados.size + 1 === JOGOS_ESTREIA.length) {
      await tx.estreiaJogos.update({ where: { clienteId }, data: { concluidaEm: nova.criadoEm } });
    }
    if (ficha.referencia !== FICHA_INDIVIDUAL_DIVULGACAO.referencia) await registrarGiroRoleta(tx, nova);
    for (const p of new Set(ganhos)) {
      const e = estoque.get(p.id);
      if (e !== null && e !== undefined) await tx.jogoPremio.update({ where: { id: p.id }, data: { estoque: Math.max(0, e) } });
    }
    await auditar(tx, null, "jogo_jogar", "cliente", clienteId, {
      jogo: jogoId, jogada: nova.id, origem: ficha.origem, premios: ganhos.map((p) => p.rotulo), vitoria: ganhos.length > 0,
    });
    return nova.id;
  });

  if (typeof jogada !== "string") throw semPremios(jogada.semPremiosEm);
  const r = await db.jogada.findUniqueOrThrow({ where: { id: jogada }, include: { premios: { include: { agendamento: true } } } });
  return repetida(r, clienteId, jogoId, o.estreia);
}

function repetida(j: Jogada & { premios: (PremioGanho & { agendamento: { id: string; inicio: Date } | null })[] }, clienteId: string, jogoId: string, estreia?: boolean) {
  if (j.clienteId !== clienteId || j.jogoId !== jogoId || (estreia !== undefined && estreia !== (j.origem === "ESTREIA"))) {
    throw new ErroNegocio("Jogada inválida. Atualize a página.", 409, "chave");
  }
  return paraCliente(j);
}

async function entregar(tx: Tx, jogo: Jogo, jogada: Jogada, p: JogoPremio, mult: number, soAtendimento: boolean) {
  const expiraEm = new Date(Date.now() + jogo.validadeDias * DIA);
  const valor = p.tipo === "CREDITO" ? comBonus(p.valorCentavos, mult) : p.valorCentavos;
  const beneficio = p.tipo === "CREDITO"
    ? await tx.beneficio.create({
        data: {
          clienteId: jogada.clienteId, valorCentavos: valor, expiraEm, soAtendimento, motivo: jogo.tipo === "ROLETA" ? "ROLETA" : "JOGO",
          descricao: `${jogo.nome}: ${p.rotulo}${mult > 100 ? ` (bônus x${(mult / 100).toFixed(1)})` : ""}`,
        },
      })
    : null;
  return tx.premioGanho.create({
    data: {
      codigo: await codigoLivre(tx), jogadaId: jogada.id, jogoId: jogo.id, clienteId: jogada.clienteId, premioId: p.id,
      rotulo: p.rotulo, tipo: p.tipo, raridade: p.raridade, icone: p.icone, valorCentavos: valor, percentual: p.percentual,
      servicoId: p.servicoId, multiplicador: p.tipo === "CREDITO" ? mult : 100, custoCentavos: p.tipo === "CREDITO" ? 0 : p.custoCentavos,
      // Credito ja esta no saldo: o premio foi entregue.
      status: p.tipo === "CREDITO" ? "UTILIZADO" : "DISPONIVEL", utilizadoEm: p.tipo === "CREDITO" ? new Date() : null,
      beneficioId: beneficio?.id, expiraEm,
    },
  });
}

async function codigoLivre(tx: Tx) {
  for (let i = 0; i < 8; i++) {
    const c = codigoDoPremio(randomBytes(6));
    if (!(await tx.premioGanho.findUnique({ where: { codigo: c }, select: { id: true } }))) return c;
  }
  throw new Error("Não consegui gerar o código do prêmio.");
}

// ---------------- leitura para o cliente
type PremioComAgenda = PremioGanho & { agendamento: { id: string; inicio: Date } | null };

export function premioParaCliente(p: PremioComAgenda): PremioCliente {
  return {
    id: p.id, codigo: p.codigo, jogoId: p.jogoId, rotulo: p.rotulo, tipo: p.tipo, raridade: p.raridade, icone: p.icone,
    ...(p.jogoId === JOGO_HIDRATACAO && p.servicoId ? { hidratacaoId: p.servicoId } : {}),
    valorCentavos: p.valorCentavos, percentual: p.percentual, status: p.status,
    expiraEm: p.expiraEm?.toISOString() ?? null, criadoEm: p.criadoEm.toISOString(), utilizadoEm: p.utilizadoEm?.toISOString() ?? null,
    agendamento: p.agendamento && p.status === "RESERVADO" ? { id: p.agendamento.id, inicio: p.agendamento.inicio.toISOString() } : null,
  };
}

export function paraCliente(j: Jogada & { premios: PremioComAgenda[] }): JogadaCliente {
  const resultado = { ...j.resultado as unknown as ResultadoJogada };
  // Rodadas antigas guardavam o valor efetivamente pago no prêmio, separado da fatia.
  if (resultado.tipo === "ROLETA" && Array.isArray(resultado.fatias)) {
    resultado.fatias = resultado.fatias.map((f, i) => {
      if (f.tipo !== "CREDITO") return f;
      const valor = f.valorCentavos ?? (i === resultado.indice ? j.premios.find(p => p.tipo === "CREDITO")?.valorCentavos : undefined);
      return valor === undefined ? f : { ...f, valorCentavos: valor, rotulo: reais(valor) };
    });
  }
  return {
    id: j.id, jogoId: j.jogoId, tipo: j.tipo, vitoria: j.vitoria, multiplicador: j.multiplicador,
    resultado,
    premios: [...j.premios].sort((a, b) => +a.criadoEm - +b.criadoEm || a.id.localeCompare(b.id)).map(premioParaCliente),
    revelada: !!j.reveladaEm, criadoEm: j.criadoEm.toISOString(),
  };
}

/** A tela terminou a animacao: a jogada nao aparece mais como pendente. */
export async function marcarRevelada(clienteId: string, jogadaId: string) {
  await db.jogada.updateMany({ where: { id: jogadaId, clienteId, reveladaEm: null }, data: { reveladaEm: new Date() } });
}

/** Jogada sem revelar mais recente de cada jogo (ate 7 dias). */
async function pendentes(clienteId: string) {
  const js = await db.jogada.findMany({
    where: { clienteId, reveladaEm: null, criadoEm: { gte: new Date(Date.now() - 7 * DIA) } },
    orderBy: { criadoEm: "desc" }, include: { premios: { include: { agendamento: true } } },
  });
  const porJogo = new Map<string, JogadaCliente>();
  for (const j of js) if (!porJogo.has(j.jogoId)) porJogo.set(j.jogoId, paraCliente(j));
  return porJogo;
}

/** Central de jogos do cliente: jogos no ar, jogadas de cada um, vitrine de premios e jogada pendente. */
export async function centralDoCliente(clienteId: string): Promise<CentralJogos> {
  const jogos = (await listarJogos()).filter((j) => j.id !== JOGO_HIDRATACAO && noAr(j));
  const [{ fichas, estreia }, sit, pend, premios, ativos] = await Promise.all([
    contarFichas(clienteId, jogos),
    situacaoDoCliente(clienteId),
    pendentes(clienteId),
    db.jogoPremio.findMany({ where: { jogoId: { in: jogos.map((j) => j.id) }, ativo: true }, orderBy: [{ ordem: "asc" }, { criadoEm: "asc" }] }),
    db.premioGanho.count({ where: { clienteId, status: { in: ["DISPONIVEL", "RESERVADO"] } } }),
  ]);
  const assinante = !!sit?.valida;
  const exibiveis = await premiosExibiveis(premios);
  const multiplicadores = new Set(jogos.map(j => multiplicador(assinante, j.bonusAssinantePct)));
  return {
    jogos: jogos.map((j): JogoCliente => {
      const participante = estreia && participaDaEstreia(j.id);
      const doJogo = exibiveis.filter((p) => p.jogoId === j.id);
      return {
        id: j.id, tipo: j.tipo, nome: j.nome, descricao: j.descricao, raridade: participante && j.tipo === "CAIXA" ? "RARO" : j.raridade, premiosPorJogada: participante ? 1 : j.premiosPorJogada, estreia: participante,
        ativo: true, soAssinante: !participante && j.soAssinante, multiplicador: multiplicador(assinante, j.bonusAssinantePct),
        fichas: !participante && j.soAssinante && !assinante ? 0 : fichas.get(j.id)?.fichas ?? 0,
        proximaGratisEm: fichas.get(j.id)?.proximaGratisEm?.toISOString() ?? null,
        comoGanhar: participante ? [] : comoGanhar(j),
        vitrine: doJogo.filter((p) => p.tipo !== "NADA").map((p) => ({ id: p.id, rotulo: p.rotulo, tipo: p.tipo, raridade: p.raridade, icone: p.icone, cor: p.cor, chanceBps: p.chanceBps })),
        fatias: j.tipo === "ROLETA" ? fatiasDoJogo(doJogo, participante, multiplicador(assinante, j.bonusAssinantePct)) : [],
        pendente: pend.get(j.id) ?? null,
      };
    }),
    multiplicador: multiplicadores.size === 1 ? [...multiplicadores][0] : null,
    assinante,
    premiosAtivos: ativos,
  };
}

/** Um jogo da central (a tela do jogo carrega so ele). */
export async function jogoDoCliente(clienteId: string, jogoId: string) {
  const c = await centralDoCliente(clienteId);
  const j = c.jogos.find((x) => x.id === jogoId);
  if (!j) throw new ErroNegocio("Esse jogo está fora do ar no momento.", 404, "desligado");
  return { ...j, assinante: c.assinante };
}


function validadeDoPresente(envio: Parameters<typeof inicioDaValidadeDoLink>[0], dias: number) {
  const expiraEm = new Date(+inicioDaValidadeDoLink(envio) + dias * DIA);
  if (expiraEm < new Date()) throw new ErroNegocio("Esse presente venceu.", 410, "vencido");
  return expiraEm;
}

/**
 * Jogada de presente da campanha: uma por mensagem enviada, valida pelos dias de validade do jogo.
 * Abrir de novo devolve a mesma jogada.
 */
export async function jogarPelaCampanha(token: string, o: OpcoesJogada = {}) {
  const envio = await db.campanhaEnvio.findUnique({ where: { token, ...envioComLinkLiberado }, include: { campanha: { include: { jogo: true } } } });
  const jogo = envio?.campanha.jogo;
  if (!envio || !jogo || envio.status !== "ENVIADO") throw naoEncontrado("Link");
  const testeFrio = permiteRoletaTeste(token, envio.campanha, envio.lote);
  if (token.startsWith(PREFIXO_TESTE_FRIO) && !testeFrio) throw naoEncontrado("Link");
  if (envio.jogadaId) {
    const j = await db.jogada.findUniqueOrThrow({ where: { id: envio.jogadaId }, include: { premios: { include: { agendamento: true } } } });
    return { jogada: paraCliente(j), jaJogou: true };
  }
  const hidratacao = jogo.id === JOGO_HIDRATACAO;
  if (hidratacao && !campanhaDeHidratacao(envio.campanhaId)) throw naoEncontrado("Link");
  const fichaId = testeFrio ? undefined : await fichaDoEnvio(db, jogo.id, envio.clienteId, envio.id, validadeDoPresente(envio, jogo.validadeDias));
  const conviteDaRoleta = jogo.tipo === "ROLETA" && (ehJornadaComRoleta(token) || campanhaDaRoletaDosFrios(envio.campanhaId) || hidratacao);
  const chave = hidratacao ? chaveHidratacao(envio.clienteId) : `campanha:${envio.id}`;
  const jogada = await executarJogada(envio.clienteId, jogo.id, chave, { ...o, fichaId },
    conviteDaRoleta ? { token, envioId: envio.id, campanhaId: envio.campanhaId, testeFrio } : undefined);
  if (hidratacao) await db.campanhaEnvio.updateMany({ where: { id: envio.id, clicouEm: null }, data: { clicouEm: new Date() } });
  else await db.campanhaEnvio.updateMany({ where: { id: envio.id, jogadaId: null }, data: { jogadaId: jogada.id, clicouEm: envio.clicouEm ?? new Date() } });
  return { jogada, jaJogou: false };
}

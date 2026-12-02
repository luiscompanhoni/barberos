/**
 * Fichas (direito a uma jogada). Sao criadas sob demanda a partir do que o cliente fez desde que o jogo ligou:
 * atendimento concluido, indicacao que veio, mensalidade paga, aniversario e jogada gratis do periodo.
 * Cada evento libera no maximo uma vez (chave unica no banco), entao sincronizar de novo nunca duplica.
 */
import type { Jogo, Prisma } from "@prisma/client";
import { configuracao } from "@/lib/agenda/carregar";
import { dataLocal } from "@/lib/agenda/tempo";
import { db } from "@/lib/db";
import { atendimentoCondicionadoAvaliacao } from "@/lib/avaliacoes/convites";
import { carregarEstreia, participaDaEstreia, type EstadoEstreia } from "./estreia";
import { fichasDevidas, gratisDevida } from "./regras";

type Tx = Prisma.TransactionClient;

/** Data a partir da qual o jogo conta eventos (ligou o jogo ou comecou o periodo, o que for mais tarde). */
export function contarDesde(j: Pick<Jogo, "contarDesde" | "inicioEm">) {
  return j.inicioEm && j.inicioEm > j.contarDesde ? j.inicioEm : j.contarDesde;
}

/** Cria as fichas que faltam para o cliente neste jogo. */
export async function sincronizarFichas(tx: Tx, clienteId: string, jogo: Jogo, agora = new Date(), estreia?: Pick<EstadoEstreia, "cadastroEm" | "concluidaEm"> | null) {
  const condicionado = await atendimentoCondicionadoAvaliacao(tx, clienteId, jogo.id, agora);
  const ativacao = contarDesde(jogo);
  const desde = estreia && estreia.cadastroEm > ativacao ? estreia.cadastroEm : ativacao;
  const fuso = (await configuracao(tx)).fuso;
  const precisa = (n: number) => n > 0;
  const [atendimentos, indicacoes, mensalidades, cliente, ultimaGratis] = await Promise.all([
    precisa(jogo.jogadasPorAtendimento)
      ? tx.agendamento.findMany({ where: { clienteId, status: "CONCLUIDO", inicio: { gte: desde },
        ...(condicionado ? { NOT: { OR: [{ id: condicionado }, { adicionalDeId: condicionado }] } } : {}),
      }, select: { id: true, origem: true, adicionalDeId: true, precoCentavos: true, servico: { select: { precoCentavos: true } } } })
      : [],
    precisa(jogo.jogadasPorIndicacao)
      ? tx.indicacao.findMany({ where: { indicadorId: clienteId, convertidaEm: { gte: desde } }, select: { id: true } })
      : [],
    precisa(jogo.jogadasRenovacaoPlano)
      ? tx.cobranca.findMany({ where: { status: "PAGA", pagaEm: { gte: desde }, assinatura: { clienteId } }, select: { id: true } })
      : [],
    precisa(jogo.jogadasAniversario) ? tx.cliente.findUnique({ where: { id: clienteId }, select: { dataNascimento: true } }) : null,
    jogo.gratisACadaDias > 0
      ? tx.fichaJogo.findFirst({ where: { clienteId, jogoId: jogo.id, origem: "GRATIS" }, orderBy: { criadoEm: "desc" }, select: { criadoEm: true } })
      : null,
  ]);

  const valor = (a: (typeof atendimentos)[number]) => a.precoCentavos || a.servico.precoCentavos;
  const adicionaisSite = new Map<string, number>();
  for (const a of atendimentos) if (a.origem === "SITE" && a.adicionalDeId) adicionaisSite.set(a.adicionalDeId, (adicionaisSite.get(a.adicionalDeId) ?? 0) + valor(a));
  const devidas = fichasDevidas(jogo, {
    // Atendimento do plano sai a R$ 0: vale o preco do servico para o valor minimo.
    atendimentos: atendimentos.filter((a) => !(a.origem === "SITE" && a.adicionalDeId)).map((a) => ({ id: a.id, valorCentavos: valor(a) + (adicionaisSite.get(a.id) ?? 0) })),
    indicacoes: indicacoes.map((i) => i.id),
    mensalidades: mensalidades.map((c) => c.id),
    nascimento: cliente?.dataNascimento ? cliente.dataNascimento.toISOString().slice(0, 10) : null,
    hoje: dataLocal(agora, fuso),
    desde: dataLocal(desde, fuso),
  });
  const ultima = ultimaGratis?.criadoEm ?? null;
  const inicioPeriodo = estreia?.concluidaEm && (!ultima || estreia.concluidaEm > ultima) ? estreia.concluidaEm : ultima;
  const gratis = gratisDevida(jogo.gratisACadaDias, inicioPeriodo, agora.getTime());
  const dados: Prisma.FichaJogoCreateManyInput[] = devidas.map((d) => ({ jogoId: jogo.id, clienteId, origem: d.origem, referencia: d.referencia }));
  if (gratis.devida) dados.push({ jogoId: jogo.id, clienteId, origem: "GRATIS", referencia: dataLocal(agora, fuso) });
  if (dados.length) await tx.fichaJogo.createMany({ data: dados, skipDuplicates: true });
  return { proximaGratisEm: gratis.proximaEm };
}

/** Filtro das fichas que ainda valem. */
export const fichasLivres = (clienteId: string, jogoId: string, agora = new Date()) => ({
  clienteId, jogoId, jogadaId: null, OR: [{ expiraEm: null }, { expiraEm: { gt: agora } }],
});

/** Quantas jogadas o cliente tem em cada jogo (sincroniza antes). */
export async function contarFichas(clienteId: string, jogos: Jogo[]) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`jogos:${clienteId}`}))`;
    const cadastro = await carregarEstreia(tx, clienteId);
    if (cadastro && !cadastro.concluidaEm) {
      const fichas = new Map(jogos.map(j => [j.id, {
        fichas: Number(participaDaEstreia(j.id) && !cadastro.usados.has(j.id)), proximaGratisEm: null as Date | null,
      }]));
      return { estreia: true, fichas };
    }
    const proximas = new Map<string, Date | null>();
    const agora = new Date();
    for (const jogo of jogos) proximas.set(jogo.id, (await sincronizarFichas(tx, clienteId, jogo, agora, cadastro)).proximaGratisEm);
    const n = await tx.fichaJogo.groupBy({
      by: ["jogoId"], where: { clienteId, jogoId: { in: jogos.map(j => j.id) }, jogadaId: null,
        OR: [{ expiraEm: null }, { expiraEm: { gt: agora } }] }, _count: true,
    });
    const qtd = new Map(n.map(x => [x.jogoId, x._count]));
    return { estreia: false, fichas: new Map(jogos.map(j => [j.id, { fichas: qtd.get(j.id) ?? 0, proximaGratisEm: proximas.get(j.id) ?? null }])) };
  });
}

/** Textos de "como ganhar mais jogadas" a partir das regras do jogo. */
export function comoGanhar(j: Jogo) {
  const t: string[] = [];
  const vez = (n: number) => (n === 1 ? "1 jogada" : `${n} jogadas`);
  if (j.jogadasPorAtendimento > 0) {
    t.push(j.valorMinimoAtendimentoCentavos > 0
      ? `${vez(j.jogadasPorAtendimento)} por atendimento a partir de R$ ${(j.valorMinimoAtendimentoCentavos / 100).toFixed(0)}`
      : `${vez(j.jogadasPorAtendimento)} por atendimento concluído`);
  }
  if (j.jogadasPorIndicacao > 0) t.push(`${vez(j.jogadasPorIndicacao)} por amigo indicado que vier`);
  if (j.jogadasAniversario > 0) t.push(`${vez(j.jogadasAniversario)} no seu aniversário`);
  if (j.jogadasRenovacaoPlano > 0) t.push(`${vez(j.jogadasRenovacaoPlano)} a cada mensalidade do plano`);
  if (j.gratisACadaDias > 0) t.push(`1 jogada grátis a cada ${j.gratisACadaDias} dias`);
  if (j.soAssinante) t.push("Exclusivo para assinantes");
  return t;
}

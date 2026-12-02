import type { Prisma } from "@prisma/client";
import { configuracao } from "@/lib/agenda/carregar";
import { colunaParaData, dataLocal, dataParaColuna, instanteLocal, somarDias } from "@/lib/agenda/tempo";
import { auditar } from "@/lib/auditoria";
import { BALCAO, type Sessao } from "@/lib/auth/sessao";
import { hhmmParaMinutos } from "@/lib/checklist/regras";
import { db } from "@/lib/db";
import { ErroNegocio, naoEncontrado, proibido } from "@/lib/erros";

export type ParticipanteChecklist = { id: string; usuarioId: string; barbeiroId: string | null; nome: string };
type Pessoa = { id: string; usuarioId: string | null; barbeiroId: string | null };
type Evento = { usuarioId: string | null; acao: string; criadoEm: Date; avaliadoEm?: string | null };
type ItemApuracao = {
  participanteId: string;
  data: string;
  horario: string | null;
  feitoEm: Date | null;
  avaliacao: "VALIDADO" | "RE" | null;
  avaliadoEm: Date | null;
  motivoExclusao: string | null;
  auditoria: Evento[];
};

type LinhaChecklist = {
  id: string; nome: string; atribuidas: number; validadasNoPrazo: number;
  devolucoes: number; taxa: number | null; posicao: number | null;
};

const eventosAvaliacao = ["checklist_validado", "checklist_re", "checklist_desfazer_avaliacao"];
const inaplicavel = "campeonato_checklist_inaplicavel";

function prazoCumprido(item: ItemApuracao, fuso: string) {
  if (!item.feitoEm || dataLocal(item.feitoEm, fuso) !== item.data) return false;
  const minutos = item.horario ? hhmmParaMinutos(item.horario) : NaN;
  const temHorario = Number.isFinite(minutos) && minutos >= 0 && minutos < 1440;
  return !temHorario || +item.feitoEm <= instanteLocal(item.data, minutos, fuso);
}

function autorDaAvaliacao(participante: Pick<ParticipanteChecklist, "usuarioId">, donoUsuarioId: string, revisorUsuarioId: string | null) {
  return participante.usuarioId === donoUsuarioId ? revisorUsuarioId : donoUsuarioId;
}

function compararChecklist(a: LinhaChecklist, b: LinhaChecklist) {
  if (!a.atribuidas || !b.atribuidas) return Number(!a.atribuidas) - Number(!b.atribuidas);
  // Compara frações sem arredondar o placar.
  return b.validadasNoPrazo * a.atribuidas - a.validadasNoPrazo * b.atribuidas || a.devolucoes - b.devolucoes;
}

export function classificarChecklist(
  participantes: Pick<ParticipanteChecklist, "id" | "usuarioId" | "nome">[],
  itens: ItemApuracao[],
  donoUsuarioId: string,
  revisorUsuarioId: string | null,
  fuso = "America/Sao_Paulo",
): LinhaChecklist[] {
  const revisor = revisorUsuarioId !== donoUsuarioId && !participantes.some(p => p.usuarioId === revisorUsuarioId) ? revisorUsuarioId : null;
  const linhas = participantes.map<LinhaChecklist>(p => {
    const atribuidas = itens.filter(i => i.participanteId === p.id && i.motivoExclusao === null);
    const autor = autorDaAvaliacao(p, donoUsuarioId, revisor);
    let validadasNoPrazo = 0, devolucoes = 0;
    for (const item of atribuidas) {
      if (!autor) continue;
      const carimbo = item.avaliadoEm?.toISOString();
      const eventosComCarimbo = item.auditoria.filter(e => e.avaliadoEm !== undefined);
      const ultima = eventosComCarimbo.length ? eventosComCarimbo.findLast(e => e.avaliadoEm === carimbo) : item.auditoria.at(-1);
      devolucoes += item.auditoria.filter(e => e.usuarioId === autor && e.acao === "checklist_re").length;
      if (item.avaliacao === "VALIDADO" && item.avaliadoEm && item.feitoEm && item.avaliadoEm >= item.feitoEm &&
        ultima?.usuarioId === autor && ultima.acao === "checklist_validado" &&
        prazoCumprido(item, fuso)) validadasNoPrazo++;
    }

    return { id: p.id, nome: p.nome, atribuidas: atribuidas.length, validadasNoPrazo, devolucoes, taxa: atribuidas.length ? validadasNoPrazo / atribuidas.length : null, posicao: null };
  }).sort((a, b) => compararChecklist(a, b) || a.nome.localeCompare(b.nome, "pt-BR"));

  return linhas.map((linha, i) => {
    if (linha.taxa === null) return linha;
    const anterior = linhas[i - 1];
    linha.posicao = anterior && compararChecklist(anterior, linha) === 0 ? anterior.posicao : i + 1;
    return linha;
  });
}

function pessoaDoParticipante(pessoas: Pessoa[], participante: ParticipanteChecklist) {
  return pessoas.find(p => p.usuarioId === participante.usuarioId) ??
    (participante.barbeiroId ? pessoas.find(p => !p.usuarioId && p.barbeiroId === participante.barbeiroId) : undefined);
}

export async function confirmarRevisor(tx: Prisma.TransactionClient, participantes: Pick<ParticipanteChecklist, "usuarioId">[], donoUsuarioId: string, revisorUsuarioId: string | null) {
  if (!revisorUsuarioId || revisorUsuarioId === donoUsuarioId || participantes.some(p => p.usuarioId === revisorUsuarioId)) return null;
  const revisor = await tx.usuario.findUnique({ where: { id: revisorUsuarioId }, select: { ativo: true, papel: true } });
  return revisor?.ativo && BALCAO.includes(revisor.papel) ? revisorUsuarioId : null;
}

type Faixa = { de: string; ate: string };
type Janela = { id: string; inicio: Date; fim: Date };
const seletorPessoa = { id: true, usuarioId: true, barbeiroId: true } as const;

async function motivosDeFolga(tx: Prisma.TransactionClient, pessoas: Pessoa[], faixa: Faixa, fuso: string) {
  const barbeiroIds = pessoas.flatMap(p => p.barbeiroId ? [p.barbeiroId] : []);
  const [justificativas, excecoes, solicitacoes, bloqueios] = await Promise.all([
    tx.presencaJustificativa.findMany({
      where: { pessoaId: { in: pessoas.map(p => p.id) }, tipo: "FOLGA", data: { gte: faixa.de, lte: faixa.ate } },
      select: { pessoaId: true, data: true, motivo: true },
    }),
    tx.excecaoAgenda.findMany({
      where: { barbeiroId: { in: barbeiroIds }, tipo: "FOLGA", data: { gte: dataParaColuna(faixa.de), lte: dataParaColuna(faixa.ate) } },
      select: { barbeiroId: true, data: true, motivo: true },
    }),
    tx.solicitacaoHorario.findMany({
      where: { barbeiroId: { in: barbeiroIds }, tipo: "FOLGA", status: "APROVADA", decididoEm: { lt: new Date(instanteLocal(somarDias(faixa.ate, 1), 0, fuso)) } },
      select: { barbeiroId: true, proposto: true },
    }),
    tx.bloqueio.findMany({
      where: { barbeiroId: { in: barbeiroIds }, inicio: { gte: new Date(instanteLocal(faixa.de, 0, fuso)), lt: new Date(instanteLocal(somarDias(faixa.ate, 1), 0, fuso)) } },
      select: { barbeiroId: true, inicio: true, fim: true },
    }),
  ]);
  const pessoaPorBarbeiro = new Map(pessoas.map(p => [p.barbeiroId, p.id]));
  const folgas = new Map(justificativas.map(j => [j.pessoaId + "|" + j.data, j.motivo || "Folga registrada"]));
  for (const excecao of excecoes) {
    const pessoaId = pessoaPorBarbeiro.get(excecao.barbeiroId);
    if (pessoaId) folgas.set(pessoaId + "|" + colunaParaData(excecao.data), excecao.motivo || "Folga registrada na agenda");
  }
  for (const solicitacao of solicitacoes) {
    const p = registro(solicitacao.proposto);
    const data = p?.data;
    const pessoaId = pessoaPorBarbeiro.get(solicitacao.barbeiroId);
    if (!p || !pessoaId || typeof data !== "string" || data < faixa.de || data > faixa.ate) continue;
    // Uma solicitação antiga só vale enquanto o bloqueio aprovado continua na agenda.
    if (bloqueios.some(b => b.barbeiroId === solicitacao.barbeiroId && +b.inicio === instanteLocal(data, 0, fuso) &&
      +b.fim === instanteLocal(somarDias(data, 1), 0, fuso))) {
      folgas.set(pessoaId + "|" + data, typeof p.motivo === "string" && p.motivo ? p.motivo : "Folga aprovada");
    }
  }
  return folgas;
}

function registro(dados: Prisma.JsonValue) {
  return dados && typeof dados === "object" && !Array.isArray(dados) ? dados : null;
}

export async function apurarChecklist(
  inicio: Date,
  fim: Date,
  participantes: ParticipanteChecklist[],
  donoUsuarioId: string,
  revisorUsuarioId: string | null,
  { campeonatoId, agora = new Date(), tx = db }: { campeonatoId: string; agora?: Date; tx?: Prisma.TransactionClient },
) {
  const [cfg, revisor, pessoas] = await Promise.all([
    configuracao(tx),
    confirmarRevisor(tx, participantes, donoUsuarioId, revisorUsuarioId),
    tx.checklistPessoa.findMany({
      where: { funcao: { not: null }, OR: [
        { usuarioId: { in: participantes.map(p => p.usuarioId) } },
        { usuarioId: null, barbeiroId: { in: participantes.flatMap(p => p.barbeiroId ? [p.barbeiroId] : []) } },
      ] },
      select: seletorPessoa,
    }),
  ]);
  const participantePorPessoa = new Map<string, string>();
  const pessoasParticipantes: Pessoa[] = [];
  for (const participante of participantes) {
    const p = pessoaDoParticipante(pessoas, participante);
    if (p) {
      participantePorPessoa.set(p.id, participante.id);
      pessoasParticipantes.push({ ...p, barbeiroId: participante.barbeiroId ?? p.barbeiroId });
    }
  }

  if (agora < inicio || !participantePorPessoa.size) return classificarChecklist(participantes, [], donoUsuarioId, revisor, cfg.fuso);
  const faixa = { de: dataLocal(inicio, cfg.fuso), ate: dataLocal(Math.min(+fim - 1, +agora), cfg.fuso) };
  const [tarefas, folgas] = await Promise.all([
    tx.checklistItem.findMany({
      where: { pessoaId: { in: [...participantePorPessoa.keys()] }, data: { gte: dataParaColuna(faixa.de), lte: dataParaColuna(faixa.ate) } },
      select: { id: true, pessoaId: true, data: true, horario: true, feito: true, feitoEm: true, avaliacao: true, avaliadoEm: true },
    }),
    motivosDeFolga(tx, pessoasParticipantes, faixa, cfg.fuso),
  ]);

  const eventos = await tx.auditoria.findMany({
    where: {
      entidade: "checklist_item", entidadeId: { in: tarefas.map(t => t.id) }, criadoEm: { gte: inicio, lte: agora },
      OR: [{ acao: { in: eventosAvaliacao } }, { acao: inaplicavel, dados: { path: ["campeonatoId"], equals: campeonatoId } }],
    },
    select: { entidadeId: true, usuarioId: true, acao: true, criadoEm: true, dados: true },
    orderBy: [{ criadoEm: "asc" }, { id: "asc" }],
  });
  const auditoria = new Map<string, Evento[]>();
  const exclusoes = new Map<string, string>();
  for (const e of eventos) {
    if (e.acao === inaplicavel) {
      const motivo = registro(e.dados)?.motivo;
      if (typeof motivo === "string" && motivo.trim()) exclusoes.set(e.entidadeId, motivo);
    } else {
      const historico = auditoria.get(e.entidadeId) ?? [];
      const carimbo = registro(e.dados)?.avaliadoEm;
      historico.push({ ...e, ...(typeof carimbo === "string" || carimbo === null ? { avaliadoEm: carimbo } : {}) });
      auditoria.set(e.entidadeId, historico);
    }
  }
  const itens = tarefas.flatMap<ItemApuracao>(tarefa => {
    const participanteId = participantePorPessoa.get(tarefa.pessoaId);
    if (!participanteId) return [];
    const data = colunaParaData(tarefa.data);
    const feitoEm = tarefa.feito && tarefa.feitoEm && tarefa.feitoEm >= inicio && tarefa.feitoEm < fim && tarefa.feitoEm <= agora ? tarefa.feitoEm : null;
    return [{ ...tarefa, participanteId, data, feitoEm, motivoExclusao: exclusoes.get(tarefa.id) ?? folgas.get(tarefa.pessoaId + "|" + data) ?? null, auditoria: auditoria.get(tarefa.id) ?? [] }];
  });

  return classificarChecklist(participantes, itens, donoUsuarioId, revisor, cfg.fuso);
}

export async function registrarTarefaInaplicavel(
  sessao: Sessao,
  campeonato: Janela,
  participantes: ParticipanteChecklist[],
  donoUsuarioId: string,
  revisorUsuarioId: string | null,
  itemId: string,
  motivoOriginal: string,
) {
  const motivo = motivoOriginal.trim();
  if (!motivo || motivo.length > 200) throw new ErroNegocio("Informe um motivo de até 200 caracteres.");
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"campeonato:" + campeonato.id}))`;
    const [tarefa, cfg, atual] = await Promise.all([
      tx.checklistItem.findUnique({ where: { id: itemId }, select: { data: true, pessoa: { select: seletorPessoa } } }),
      configuracao(tx),
      tx.campeonato.findUnique({ where: { id: campeonato.id }, select: {
        inicio: true, fim: true, encerradoEm: true, donoUsuarioId: true, revisorUsuarioId: true, participantes: { select: { id: true } },
      } }),
    ]);
    if (!atual) throw naoEncontrado("Campeonato");
    if (atual.encerradoEm) throw new ErroNegocio("Campeonato encerrado.", 409);
    if (atual.donoUsuarioId !== donoUsuarioId || atual.revisorUsuarioId !== revisorUsuarioId) {
      throw new ErroNegocio("A equipe do campeonato mudou. Atualize a página.", 409);
    }
    const inscritos = participantes.filter(p => atual.participantes.some(i => i.id === p.id));
    const revisor = await confirmarRevisor(tx, inscritos, donoUsuarioId, revisorUsuarioId);
    const participante = tarefa && inscritos.find(p => pessoaDoParticipante([tarefa.pessoa], p));
    if (!tarefa || !participante) throw naoEncontrado("Tarefa do campeonato");
    const autor = autorDaAvaliacao(participante, donoUsuarioId, revisor);
    if (!autor || sessao.usuarioId !== autor || !BALCAO.includes(sessao.papel)) throw proibido();
    const data = colunaParaData(tarefa.data);
    if (data < dataLocal(atual.inicio, cfg.fuso) || data > dataLocal(Math.min(+atual.fim - 1, Date.now()), cfg.fuso)) {
      throw new ErroNegocio("A tarefa está fora do período do campeonato.", 409);
    }
    const anterior = await tx.auditoria.findFirst({
      where: { entidade: "checklist_item", entidadeId: itemId, acao: inaplicavel, dados: { path: ["campeonatoId"], equals: campeonato.id } },
      select: { dados: true },
    });
    if (anterior) {
      if (registro(anterior.dados)?.motivo !== motivo) throw new ErroNegocio("A tarefa já tem um motivo registrado.", 409);
      return { registrado: true };
    }
    await auditar(tx, sessao.usuarioId, inaplicavel, "checklist_item", itemId, { campeonatoId: campeonato.id, motivo });
    return { registrado: true };
  });
}

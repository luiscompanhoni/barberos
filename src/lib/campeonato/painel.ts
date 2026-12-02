import { BALCAO, EQUIPE, type Sessao } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { z } from "zod";
import { apurarChecklist } from "./checklist";
import { apurarVendasPlanoCampeonato } from "./vendas";
import { dadosDoPlacar, participantesComBarbeiro } from "./boletins";
import { acessoCampeonato, CAMPEONATO_ID, exigirCampeonatoHabilitado, CONTA_BLACK, participantesEmOrdem } from "./campanha";
import { instagramCampeonatoConfigurado } from "./instagram";
import { corteDoReel } from "./placar";

const linha = z.object({ nome: z.string(), posicao: z.number() });
const zBoletim = z.object({ individual: z.array(linha), duplas: z.array(linha), classificados: z.number() });
const zChecklist = z.array(z.object({ nome: z.string(), posicao: z.number().nullable() }));
const selectConta = { chave: true, username: true, expiraEm: true, falha: true } as const;

async function usuariosDaConfiguracao() {
  return db.usuario.findMany({ where: { ativo: true, papel: { in: EQUIPE } }, select: {
    id: true, nome: true, papel: true,
  }, orderBy: { nome: "asc" } });
}

export async function carregarPainelCampeonato(s: Sessao, agora = new Date()) {
  exigirCampeonatoHabilitado();
  const c = await db.campeonato.findUnique({ where: { id: CAMPEONATO_ID }, include: { participantes: participantesEmOrdem } });
  if (!c) return { tipo: "configuracao" as const, agora, usuarios: s.papel === "DONO" ? await usuariosDaConfiguracao() : [] };
  const acesso = acessoCampeonato(s, c);
  const pessoas = c.participantes.map(({ id, usuarioId, nome, dupla }) => ({ id, usuarioId, nome, dupla }));
  const info = { nome: c.nome, inicio: c.inicio, fim: c.fim, publicadoEm: c.publicadoEm, encerradoEm: c.encerradoEm, metaViews: c.metaViews, pisoViews: c.pisoViews };
  if (acesso.revisor) {
    const participantes = await participantesComBarbeiro(db, c);
    const [checklist, aceite] = await Promise.all([
      apurarChecklist(c.inicio, c.fim, participantes, c.donoUsuarioId, c.revisorUsuarioId, { campeonatoId: c.id, agora }),
      db.auditoria.findFirst({ where: { acao: "campeonato_checklist_homologar", entidade: "campeonato", entidadeId: c.id, usuarioId: s.usuarioId }, select: { id: true } }),
    ]);
    return { tipo: "revisor" as const, info, checklist, homologado: !!aceite, podeHomologar: !!c.publicadoEm && agora >= c.fim };
  }
  const boletim = await db.campeonatoBoletim.findFirst({ where: { campeonatoId: c.id }, orderBy: [{ corteEm: "desc" }, { publicadoEm: "desc" }] });
  const publicado = boletim ? { corteEm: boletim.corteEm, final: boletim.chave === "FINAL", posicoes: zBoletim.parse(boletim.posicoes),
    vencedoras: boletim.vencedores.map(dupla => pessoas.filter(p => p.dupla === dupla).map(p => p.nome).join(" e ")), checklist: zChecklist.nullable().parse(boletim.checklist),
  } : null;
  const idParticipante = acesso.participante?.id;
  const [conta, reelsPessoais] = idParticipante ? await Promise.all([
    db.campeonatoConta.findUnique({ where: { campeonatoId_chave: { campeonatoId: c.id, chave: idParticipante } }, select: selectConta }),
    db.campeonatoReel.findMany({ where: { campeonatoId: c.id, participanteId: idParticipante }, orderBy: { publicadoEm: "desc" },
      select: { id: true, url: true, publicadoEm: true, compartilhado: true, conferidoEm: true, motivoExclusao: true },
    }).then(reels => reels.map(r => ({ ...r, corte: corteDoReel(r.publicadoEm) }))),
  ]) : [null, []];
  const comum = { agora, info, publicado, conta, reelsPessoais, meuId: idParticipante ?? null, aceitaLembrete: acesso.participante?.aceitaLembrete ?? false,
    instagramConfigurado: instagramCampeonatoConfigurado() };
  if (!acesso.dono) return { tipo: "participante" as const, ...comum,
    dupla: pessoas.filter(p => p.dupla === acesso.participante?.dupla).map(p => p.nome),
  };
  const participantes = await participantesComBarbeiro(db, c);
  const [metricas, contas, checklist, vendas, usuarios, ultimosEnvios] = await Promise.all([
    dadosDoPlacar(db, c, agora),
    db.campeonatoConta.findMany({ where: { campeonatoId: c.id }, select: selectConta }),
    apurarChecklist(c.inicio, c.fim, participantes, c.donoUsuarioId, c.revisorUsuarioId, { campeonatoId: c.id, agora }),
    apurarVendasPlanoCampeonato(c, participantes, agora),
    c.publicadoEm ? Promise.resolve([]) : usuariosDaConfiguracao(),
    db.campeonatoEnvio.groupBy({ by: ["estado"], where: { campeonatoId: c.id }, _count: { _all: true } }),
  ]);
  return { tipo: "dono" as const, ...comum, pessoas, metricas, contas, checklist, vendas, usuarios, ultimosEnvios,
    contaBlack: contas.find(a => a.chave === CONTA_BLACK) ?? null, baseViews: c.baseViews, viewsBlack: c.viewsBlack, viewsBlackEm: c.viewsBlackEm,
    contatos: c.contatos, agendados: c.agendados, atendidos: c.atendidos, lembreteMinuto: c.lembreteMinuto, revisorUsuarioId: c.revisorUsuarioId,
    publicarHabilitado: process.env.CAMPEONATO_PUBLICACAO_HABILITADA === "true", papeisRevisores: BALCAO,
  };
}

export type PainelCampeonato = Awaited<ReturnType<typeof carregarPainelCampeonato>>;

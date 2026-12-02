import type { Prisma } from "@prisma/client";
import { auditar } from "@/lib/auditoria";
import type { Sessao } from "@/lib/auth/sessao";
import { ErroNegocio, proibido } from "@/lib/erros";
import { apurarChecklist, confirmarRevisor } from "./checklist";
import { exigirAberto, exigirDonoCampeonato, obterCampeonato, transacaoCampeonato, type CampeonatoComEquipe, type Tx } from "./campanha";
import { apurarPlacar, corteDoReel, selecionarMedicao, somentePosicoes } from "./placar";

export const selectMedicao = { views: true, shares: true, comments: true, likes: true, saved: true, reach: true,
  tempoMedioMs: true, origem: true, observadoEm: true,
} as const;

export async function dadosDoPlacar(tx: Tx, c: CampeonatoComEquipe, referencia: Date) {
  const reels = await tx.campeonatoReel.findMany({ where: { campeonatoId: c.id, inscritoEm: { lte: referencia },
    publicadoEm: { gte: c.inicio, lt: c.fim, lte: referencia },
  }, orderBy: { publicadoEm: "desc" }, select: {
    id: true, participanteId: true, compartilhado: true, publicadoEm: true, url: true, conferidoEm: true, motivoExclusao: true,
    falha: true, ultimaTentativa: true, instagramMediaId: true,
    medicoes: { where: { observadoEm: { lte: referencia }, registradoEm: { lte: referencia } }, select: selectMedicao },
  } });
  const reelComMedicao = reels.map(({ medicoes, ...reel }) => ({ ...reel,
    medicao: selecionarMedicao(reel.publicadoEm, medicoes, referencia), corte: corteDoReel(reel.publicadoEm),
  }));
  return { reels: reelComMedicao, placar: apurarPlacar(c.participantes, reelComMedicao.filter(reel => !reel.motivoExclusao).map(reel => ({ ...reel,
    medicao: reel.conferidoEm && reel.conferidoEm <= referencia ? reel.medicao : null,
  })), c.pisoViews) };
}

export async function publicarBoletimSemanal(referencia: Date) {
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    if (!c.publicadoEm || c.encerradoEm || referencia <= c.inicio || referencia > c.fim) return;
    const chave = referencia.toISOString().slice(0, 10);
    if (await tx.campeonatoBoletim.findUnique({ where: { campeonatoId_chave: { campeonatoId: c.id, chave } }, select: { id: true } })) return;
    const { placar } = await dadosDoPlacar(tx, c, referencia);
    await tx.campeonatoBoletim.create({ data: { campeonatoId: c.id, chave, corteEm: referencia, posicoes: somentePosicoes(placar), vencedores: [] } });
  });
}

export async function participantesComBarbeiro(tx: Tx, c: CampeonatoComEquipe) {
  const barbeiros = await tx.barbeiro.findMany({ where: { usuarioId: { in: c.participantes.map(p => p.usuarioId) } }, select: { id: true, usuarioId: true } });
  return c.participantes.map(p => ({ ...p, barbeiroId: barbeiros.find(b => b.usuarioId === p.usuarioId)?.id ?? null }));
}

export async function encerrarCampeonato(s: Sessao, agora = new Date()) {
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    exigirDonoCampeonato(s, c);
    exigirAberto(c);
    if (!c.publicadoEm || agora < corteDoReel(c.fim)) throw new ErroNegocio("O fechamento abre sete dias após o fim das inscrições.", 409);
    const { placar } = await dadosDoPlacar(tx, c, agora);
    if (placar.pendentes) throw new ErroNegocio("Há Reels com medição ou elegibilidade pendente.", 409);
    const aceite = await tx.auditoria.findFirst({ where: { acao: "campeonato_checklist_homologar", entidade: "campeonato", entidadeId: c.id, usuarioId: c.revisorUsuarioId }, select: { dados: true } });
    const checklist = (aceite?.dados ?? undefined) as Prisma.InputJsonValue | undefined;
    await tx.campeonatoBoletim.create({ data: { campeonatoId: c.id, chave: "FINAL", corteEm: agora,
      posicoes: somentePosicoes(placar), vencedores: placar.vencedores, checklist,
    } });
    await tx.campeonato.update({ where: { id: c.id }, data: { encerradoEm: agora } });
    await auditar(tx, s.usuarioId, "campeonato_encerrar", "campeonato", c.id, { vencedores: placar.vencedores });
  });
}

export async function homologarChecklist(s: Sessao, agora = new Date()) {
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    const participantes = await participantesComBarbeiro(tx, c);
    const revisor = await confirmarRevisor(tx, participantes, c.donoUsuarioId, c.revisorUsuarioId);
    if (!revisor || revisor !== s.usuarioId) throw proibido();
    if (!c.publicadoEm || agora < c.fim) throw new ErroNegocio("A conferência final do checklist abre no fim das quatro semanas.", 409);
    const anterior = await tx.auditoria.findFirst({ where: { acao: "campeonato_checklist_homologar", entidade: "campeonato", entidadeId: c.id, usuarioId: revisor }, select: { id: true } });
    if (anterior) return;
    const itens = await apurarChecklist(c.inicio, c.fim, participantes, c.donoUsuarioId, revisor, { campeonatoId: c.id, agora, tx });
    if (itens.length !== 6 || itens.some(i => i.atribuidas === 0)) throw new ErroNegocio("Confira se os seis têm tarefas aplicáveis no período.", 409);
    const checklist = itens.map(i => ({ nome: i.nome, posicao: i.posicao }));
    await auditar(tx, s.usuarioId, "campeonato_checklist_homologar", "campeonato", c.id, checklist);
    await tx.campeonatoBoletim.updateMany({ where: { campeonatoId: c.id, chave: "FINAL" }, data: { checklist } });
  });
}

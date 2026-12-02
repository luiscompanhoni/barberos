const SETE_DIAS = 7 * 86_400_000;
export const INTERVALO_COLETA_MS = 60 * 60_000;
export const FUSO_CAMPEONATO = "America/Sao_Paulo";

type Pessoa = { id: string; nome: string; dupla: number };
type Medicao = { views: number | null; shares: number | null; observadoEm: Date };
export type ReelParaApuracao = { participanteId: string; compartilhado: boolean; publicadoEm: Date; medicao: Medicao | null };
type Linha = { nome: string; views: number; posicao: number };

export function corteDoReel(publicadoEm: Date) { return new Date(+publicadoEm + SETE_DIAS); }

export function selecionarMedicao<T extends Medicao>(publicadoEm: Date, medicoes: readonly T[], referencia: Date): T | null {
  const corte = +corteDoReel(publicadoEm);
  const concluido = +referencia >= corte;
  const ate = Math.min(corte, +referencia);
  const desde = concluido ? corte - INTERVALO_COLETA_MS : +publicadoEm;
  let melhor: T | null = null;
  for (const m of medicoes) {
    if (m.views === null || +m.observadoEm < desde || +m.observadoEm > ate) continue;
    if (!melhor || m.observadoEm > melhor.observadoEm) melhor = m;
  }
  return melhor;
}

function classificar<T extends { views: number }>(linhas: T[]): Array<T & { posicao: number }> {
  let posicao = 0;
  return linhas.map((linha, i) => {
    if (!i || linha.views !== linhas[i - 1].views) posicao = i + 1;
    return { ...linha, posicao };
  });
}

export function apurarPlacar(pessoas: Pessoa[], reels: ReelParaApuracao[], pisoViews: number) {
  const placarIndividual = pessoas.map(p => ({ ...p, views: 0 }));
  const codigos = [...new Set(pessoas.map(p => p.dupla))].sort((a, b) => a - b);
  const placarDuplas = codigos.map(dupla => ({
    dupla, nome: pessoas.filter(p => p.dupla === dupla).map(p => p.nome).join(" e "), views: 0, shares: 0, sharesValidos: true,
  }));
  let pendentes = 0;
  for (const reel of reels) {
    const autor = placarIndividual.find(p => p.id === reel.participanteId);
    if (!autor) continue;
    if (reel.medicao?.views == null) { pendentes++; continue; }
    const dupla = placarDuplas.find(p => p.dupla === autor.dupla)!;
    dupla.views += reel.medicao.views;
    if (reel.medicao.shares == null) dupla.sharesValidos = false;
    else dupla.shares += reel.medicao.shares;
    const creditados = reel.compartilhado ? placarIndividual.filter(p => p.dupla === autor.dupla) : [autor];
    for (const p of creditados) p.views += reel.medicao.views / creditados.length;
  }
  const individual = classificar(placarIndividual.sort((a, b) => b.views - a.views));
  const duplas = classificar(placarDuplas.sort((a, b) => b.views - a.views));
  const classificados = individual.filter(p => pisoViews > 0 && p.views >= pisoViews).length;
  const lideres = duplas.filter(d => d.posicao === 1);
  const desempate = lideres.every(d => d.sharesValidos) ? Math.max(...lideres.map(d => d.shares)) : null;
  const vencedores = classificados === 6 && !pendentes
    ? lideres.filter(d => desempate === null || d.shares === desempate).map(d => d.dupla) : [];
  return { individual, duplas, classificados, pendentes, vencedores };
}

export function somentePosicoes(p: { individual: Linha[]; duplas: Linha[]; classificados: number }) {
  return {
    individual: p.individual.map(({ nome, posicao }) => ({ nome, posicao })),
    duplas: p.duplas.map(({ nome, posicao }) => ({ nome, posicao })),
    classificados: p.classificados,
  };
}

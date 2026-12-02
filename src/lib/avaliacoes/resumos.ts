import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { planejarLotes, type Periodos } from "./lotes";
import { CATEGORIAS, notaPublica, resumirNotas, type TotaisCategorias } from "./regras";

/** Chamado sob lock por barbeiro. Resto de 1–4 respostas não altera o resumo visível. */
export async function publicarLotes(tx: Prisma.TransactionClient, barbeiroId: string) {
  const [respostas, anterior] = await Promise.all([
    tx.avaliacaoCliente.findMany({ where: { convite: { barbeiroId } }, orderBy: [{ criadoEm: "asc" }, { id: "asc" }],
      select: { id: true, criadoEm: true, publicada: true, lotePublicacao: true, nota: true,
        corte: true, atendimento: true, ambiente: true, pontualidade: true, convite: { select: { clienteId: true } } } }),
    tx.avaliacaoResumo.findUnique({ where: { barbeiroId }, select: { periodos: true, quantidade: true } }),
  ]);
  const plano = planejarLotes(respostas.map(r => ({ ...r, clienteId: r.convite.clienteId, criadaEm: r.criadoEm })), anterior?.periodos ?? {});
  if (!plano) return;
  const totais = resumirNotas(plano.publicadas), periodos = plano.periodos;
  await tx.avaliacaoResumo.upsert({ where: { barbeiroId },
    create: { barbeiroId, ...totais, periodos }, update: { ...totais, periodos },
  });
  const publicacao = await tx.avaliacaoCliente.updateMany({
    where: { id: { in: plano.ids }, publicada: false },
    data: { publicada: true, lotePublicacao: (anterior?.quantidade ?? 0) + 1 },
  });
  if (publicacao.count !== plano.ids.length) throw new Error("O lote de avaliações mudou durante a publicação.");
}

export async function resumoPublicado(barbeiroId: string) {
  const resumo = await db.avaliacaoResumo.findUnique({ where: { barbeiroId } });
  const categorias = (resumo?.categorias ?? {}) as TotaisCategorias;
  return { ...notaPublica(resumo?.quantidade ?? 0, resumo?.soma ?? 0), categorias: CATEGORIAS.map(chave => ({
    chave, media: notaPublica(categorias[chave]?.quantidade ?? 0, categorias[chave]?.soma ?? 0).media,
  })) };
}

/** Não retorna datas de respostas, comentários ou identificação dos clientes. */
export async function resumosPublicados(barbeiroIds?: string[]) {
  const [barbeiros, resumos] = await Promise.all([
    db.barbeiro.findMany({ where: barbeiroIds ? { id: { in: barbeiroIds } } : { ativo: true }, select: { id: true, nome: true }, orderBy: { ordem: "asc" } }),
    db.avaliacaoResumo.findMany({ where: barbeiroIds ? { barbeiroId: { in: barbeiroIds } } : {} }),
  ]);
  const porId = new Map(resumos.map(r => [r.barbeiroId, r]));
  return barbeiros.map(b => {
    const r = porId.get(b.id);
    const c = (r?.categorias ?? {}) as TotaisCategorias;
    return { barbeiroId: b.id, nome: b.nome, ...notaPublica(r?.quantidade ?? 0, r?.soma ?? 0),
      categorias: CATEGORIAS.map(chave => ({ chave, media: notaPublica(c[chave]?.quantidade ?? 0, c[chave]?.soma ?? 0).media })) };
  });
}

export async function resumoAvaliacaoBarbeiro(barbeiroId: string, competencia?: string) {
  const resumo = await db.avaliacaoResumo.findUnique({ where: { barbeiroId } });
  const periodos = (resumo?.periodos ?? {}) as Periodos;
  const valor = competencia ? periodos[competencia] : resumo;
  const { media, quantidade } = notaPublica(valor?.quantidade ?? 0, valor?.soma ?? 0);
  return { media, quantidade, periodo: competencia ?? "GERAL" };
}

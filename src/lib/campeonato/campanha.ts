import type { Campeonato, Prisma } from "@prisma/client";
import { z } from "zod";
import { diaSemana, instanteLocal, parseData, somarDias } from "@/lib/agenda/tempo";
import { auditar } from "@/lib/auditoria";
import { BALCAO, EQUIPE, type Sessao } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { ErroNegocio, naoEncontrado, proibido } from "@/lib/erros";
import { FUSO_CAMPEONATO } from "./placar";

export const CAMPEONATO_ID = "black-01";
export const CONTA_BLACK = "BLACK";
export const habilitado = () => process.env.CAMPEONATO_HABILITADO === "true";
export type Tx = Prisma.TransactionClient;
export const participantesEmOrdem = { orderBy: [{ dupla: "asc" }, { id: "asc" }] } satisfies Prisma.Campeonato$participantesArgs;

export function exigirCampeonatoHabilitado() {
  if (!habilitado()) throw naoEncontrado();
}

export function exigirDonoCampeonato(s: Sessao, c?: Pick<Campeonato, "donoUsuarioId">) {
  if (s.papel !== "DONO" || (c && s.usuarioId !== c.donoUsuarioId)) throw proibido();
}

export function exigirAberto(c: Pick<Campeonato, "encerradoEm">) {
  if (c.encerradoEm) throw new ErroNegocio("Campeonato encerrado.", 409);
}

export async function transacaoCampeonato<T>(acao: (tx: Tx) => Promise<T>) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`campeonato:${CAMPEONATO_ID}`}))`;
    return acao(tx);
  });
}

export async function obterCampeonato(tx: Tx = db) {
  const c = await tx.campeonato.findUnique({ where: { id: CAMPEONATO_ID }, include: { participantes: participantesEmOrdem } });
  if (!c) throw naoEncontrado("Campeonato ainda não configurado.");
  return c;
}

export type CampeonatoComEquipe = Awaited<ReturnType<typeof obterCampeonato>>;
export function acessoCampeonato(s: Sessao, c: CampeonatoComEquipe) {
  const dono = s.papel === "DONO" && s.usuarioId === c.donoUsuarioId;
  const participante = c.participantes.find(p => p.usuarioId === s.usuarioId);
  const revisor = BALCAO.includes(s.papel) && c.revisorUsuarioId === s.usuarioId;
  if (!dono && !participante && !revisor) throw proibido();
  return { dono, participante, revisor };
}

const data = z.string().refine(v => {
  try { return parseData(v).ano >= 2026; } catch { return false; }
}, "Informe uma data válida.");

export const zConfigCampeonato = z.object({
  inicio: data,
  pisoViews: z.number().int().min(0).max(100_000_000),
  metaViews: z.number().int().min(1).max(100_000_000),
  baseViews: z.number().int().min(0).max(100_000_000).nullable(),
  duplaUsuarios: z.array(z.tuple([z.string().min(1).max(60), z.string().min(1).max(60)])).length(3),
  revisorUsuarioId: z.string().min(1).max(60).nullable(),
  lembreteMinuto: z.number().int().min(0).max(1439),
}).strict();

export async function salvarCampeonato(s: Sessao, dados: z.infer<typeof zConfigCampeonato>) {
  exigirDonoCampeonato(s);
  const ids = dados.duplaUsuarios.flat();
  if (new Set(ids).size !== 6 || !ids.includes(s.usuarioId) || (dados.revisorUsuarioId && ids.includes(dados.revisorUsuarioId))) {
    throw new ErroNegocio("Selecione seis participantes distintos, inclua seu acesso e escolha um revisor de fora da disputa.", 400);
  }
  if (diaSemana(dados.inicio) !== 1) throw new ErroNegocio("Escolha uma segunda-feira para iniciar as quatro semanas.", 400);
  const inicio = new Date(instanteLocal(dados.inicio, 0, FUSO_CAMPEONATO));
  const fim = new Date(instanteLocal(somarDias(dados.inicio, 28), 0, FUSO_CAMPEONATO));
  await transacaoCampeonato(async tx => {
    const atual = await tx.campeonato.findUnique({ where: { id: CAMPEONATO_ID }, include: { participantes: true } });
    if (atual) exigirDonoCampeonato(s, atual);
    if (atual?.publicadoEm) throw new ErroNegocio("As regras ficam congeladas após a publicação.", 409);
    const usuarios = await tx.usuario.findMany({ where: { id: { in: ids }, ativo: true, papel: { in: EQUIPE } }, select: { id: true, nome: true } });
    if (usuarios.length !== 6) throw new ErroNegocio("Os seis precisam de acesso ativo de equipe.", 400);
    if (dados.revisorUsuarioId && !await tx.usuario.findFirst({ where: { id: dados.revisorUsuarioId, ativo: true, papel: { in: BALCAO } }, select: { id: true } })) {
      throw new ErroNegocio("O revisor precisa de acesso ativo ao checklist.", 400);
    }
    const removidos = atual?.participantes.filter(p => !ids.includes(p.usuarioId)).map(p => p.id) ?? [];
    if (removidos.length) {
      await tx.campeonatoConta.deleteMany({ where: { campeonatoId: CAMPEONATO_ID, chave: { in: removidos } } });
      await tx.campeonatoParticipante.deleteMany({ where: { id: { in: removidos } } });
    }
    const dadosCampanha = { inicio, fim, pisoViews: dados.pisoViews, metaViews: dados.metaViews,
      baseViews: dados.baseViews, lembreteMinuto: dados.lembreteMinuto, revisorUsuarioId: dados.revisorUsuarioId };
    await tx.campeonato.upsert({ where: { id: CAMPEONATO_ID }, update: dadosCampanha, create: {
      id: CAMPEONATO_ID, nome: "Campeonato Black Barber", donoUsuarioId: s.usuarioId, ...dadosCampanha,
    } });
    for (const [i, par] of dados.duplaUsuarios.entries()) {
      for (const usuarioId of par) {
        const valor = { dupla: i + 1, nome: usuarios.find(u => u.id === usuarioId)!.nome };
        await tx.campeonatoParticipante.upsert({ where: { campeonatoId_usuarioId: { campeonatoId: CAMPEONATO_ID, usuarioId } },
          update: valor, create: { campeonatoId: CAMPEONATO_ID, usuarioId, ...valor } });
      }
    }
    await auditar(tx, s.usuarioId, "campeonato_configurar", "campeonato", CAMPEONATO_ID, { ...dados, inicio: dados.inicio });
  });
}

export async function publicarCampeonato(s: Sessao, agora = new Date()) {
  if (process.env.CAMPEONATO_PUBLICACAO_HABILITADA !== "true") {
    throw new ErroNegocio("A publicação depende da liberação após a validação.", 409);
  }
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    exigirDonoCampeonato(s, c);
    if (c.publicadoEm) return;
    if (!c.pisoViews || c.baseViews === null || !c.revisorUsuarioId || c.fim <= agora || c.participantes.length !== 6) {
      throw new ErroNegocio("Defina a base, o piso, o revisor e as datas antes de publicar.", 409);
    }
    const ids = c.participantes.map(p => p.usuarioId);
    if (await tx.usuario.count({ where: { id: { in: ids }, ativo: true, papel: { in: EQUIPE } } }) !== ids.length) {
      throw new ErroNegocio("Os seis participantes precisam de acesso ativo de equipe.", 409);
    }
    if (ids.includes(c.revisorUsuarioId) || !await tx.usuario.findFirst({
      where: { id: c.revisorUsuarioId, ativo: true, papel: { in: BALCAO } }, select: { id: true },
    })) {
      throw new ErroNegocio("Escolha um revisor de fora da disputa com acesso ativo ao checklist.", 409);
    }
    if (await tx.campeonatoConta.count({ where: { campeonatoId: c.id } }) !== 7) {
      throw new ErroNegocio("Cadastre o Instagram da Black e dos seis participantes.", 409);
    }
    await tx.campeonato.update({ where: { id: c.id }, data: { publicadoEm: agora } });
    await auditar(tx, s.usuarioId, "campeonato_publicar", "campeonato", c.id);
  });
}

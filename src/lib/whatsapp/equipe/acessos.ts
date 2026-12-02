import type { AcessoWhatsAppEquipe, Prisma } from "@prisma/client";
import type { Sessao } from "@/lib/auth/token";
import { auditar } from "@/lib/auditoria";
import { db } from "@/lib/db";
import { ErroNegocio, proibido } from "@/lib/erros";
import { normalizarTelefone } from "@/lib/telefone";
import { telefoneCanonico } from "@/lib/whatsapp/webhook";
import { PERFIS_WHATSAPP, type PerfilWhatsApp } from "./permissoes";

type Banco = Prisma.TransactionClient;
const pessoaSelect = { id: true, telefone: true, funcao: true, ativo: true, nome: true } as const;
const usuarioSelect = {
  id: true, telefone: true, nome: true, papel: true, ativo: true, telefoneVerificadoEm: true, sessaoVersao: true,
  barbeiro: { select: { id: true, ativo: true } },
  checklistPessoa: { select: pessoaSelect },
} as const;

export type IdentidadeWhatsAppEquipe = {
  acessoId: string; revisao: number; telefone: string; perfil: PerfilWhatsApp;
  nome: string; sessao: Sessao | null; pessoaId: string | null;
};

const normalizar = (numero: string) => telefoneCanonico(normalizarTelefone(numero) ?? numero);
const numeroAceito = (numero: string) => /^[1-9]\d{9,14}$/.test(numero);
const papeisUsuario = PERFIS_WHATSAPP.filter(p => p !== "LIMPEZA");

function variantesDe(telefone: string) {
  return /^55\d{2}9[6-9]\d{7}$/.test(telefone)
    ? [telefone, telefone.slice(0, 4) + telefone.slice(5)] : [telefone];
}

async function travarNumero(b: Banco, telefone: string) {
  await b.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`whatsapp-equipe:${telefone}`}, 0))`;
}

async function candidatos(b: Banco, telefone: string) {
  return b.usuario.findMany({
    where: { ativo: true, papel: { in: papeisUsuario }, telefone: { in: variantesDe(telefone) } },
    select: { id: true, telefoneVerificadoEm: true }, take: 2,
  });
}

async function titular(ref: { usuarioId: string | null; pessoaId: string | null }, b: Banco) {
  if (ref.usuarioId) {
    const u = await b.usuario.findUnique({ where: { id: ref.usuarioId }, select: usuarioSelect });
    if (!u || u.papel === "CLIENTE" || !PERFIS_WHATSAPP.includes(u.papel)) return null;
    const lista = u.checklistPessoa ?? (u.barbeiro
      ? await b.checklistPessoa.findUnique({ where: { barbeiroId: u.barbeiro.id }, select: pessoaSelect })
      : null);
    return {
      apto: u.ativo && !!u.telefoneVerificadoEm && (u.papel !== "BARBEIRO" || u.barbeiro?.ativo === true),
      perfil: u.papel, nome: u.nome, telefone: normalizar(u.telefone),
      pessoaId: lista?.ativo && lista.funcao && lista.telefone && normalizar(lista.telefone) === normalizar(u.telefone) ? lista.id : null,
      sessao: { usuarioId: u.id, papel: u.papel, nome: u.nome, barbeiroId: u.barbeiro?.ativo ? u.barbeiro.id : null, clienteId: null, sessaoVersao: u.sessaoVersao },
    };
  }
  const p = ref.pessoaId ? await b.checklistPessoa.findUnique({ where: { id: ref.pessoaId }, select: pessoaSelect }) : null;
  return p?.funcao === "DIARISTA" ? {
    apto: p.ativo, perfil: "LIMPEZA" as const, nome: p.nome, telefone: normalizar(p.telefone), pessoaId: p.id, sessao: null,
  } : null;
}

async function identidadeDoAcesso(acesso: AcessoWhatsAppEquipe | null, b: Banco): Promise<IdentidadeWhatsAppEquipe | null> {
  if (!acesso?.ativo) return null;
  const t = await titular(acesso, b);
  if (!t?.apto || t.telefone !== acesso.telefone) return null;
  return { acessoId: acesso.id, revisao: acesso.revisao, telefone: t.telefone, perfil: t.perfil, nome: t.nome, sessao: t.sessao, pessoaId: t.pessoaId };
}

export function identidadeWhatsAppEquipe(telefone: string, b: Banco = db) {
  return b.acessoWhatsAppEquipe.findUnique({ where: { telefone: normalizar(telefone) } })
    .then(a => identidadeDoAcesso(a, b));
}

/** Replica somente o cadastro vigente e a prova do celular. Um desligamento manual prevalece. */
export async function sincronizarAcessoEquipe(b: Banco, usuarioId: string) {
  const referencia = { usuarioId, pessoaId: null };
  const t = await titular(referencia, b);
  if (!t?.apto || !numeroAceito(t.telefone)) return null;
  await travarNumero(b, t.telefone);
  const titularVigente = await titular(referencia, b);
  if (!titularVigente?.apto || titularVigente.telefone !== t.telefone) return null;
  const a = await b.acessoWhatsAppEquipe.findUnique({ where: { usuarioId } });
  if (a && !a.ativo) return null;
  if (a?.telefone === t.telefone) return a;
  const possiveis = await candidatos(b, t.telefone);
  if (possiveis.length !== 1 || possiveis[0].id !== usuarioId) return null;
  if (await b.acessoWhatsAppEquipe.findUnique({ where: { telefone: t.telefone }, select: { id: true } })) return null;
  const gravado = a
    ? await b.acessoWhatsAppEquipe.update({ where: { id: a.id }, data: { telefone: t.telefone, revisao: { increment: 1 } } })
    : await b.acessoWhatsAppEquipe.create({ data: { usuarioId, telefone: t.telefone, ativo: true } });
  await auditar(b, usuarioId, "sincronizar_whatsapp_equipe", "acesso_whatsapp_equipe", gravado.id, {
    perfil: titularVigente.perfil, finalTelefone: t.telefone.slice(-4), origem: "cadastro_com_celular_confirmado",
  });
  return gravado;
}

export async function reconhecerEquipeWhatsApp(numero: string) {
  const telefone = normalizar(numero);
  const a = await db.acessoWhatsAppEquipe.findUnique({ where: { telefone } });
  if (a) return identidadeDoAcesso(a, db);
  const usuarios = await candidatos(db, telefone);
  if (usuarios.length !== 1 || !usuarios[0].telefoneVerificadoEm) return null;
  return db.$transaction(async tx => {
    const acesso = await sincronizarAcessoEquipe(tx, usuarios[0].id);
    return acesso?.telefone === telefone ? identidadeDoAcesso(acesso, tx) : null;
  });
}

type Ref = { tipo: "usuario" | "limpeza"; id: string };

export async function listarAcessosWhatsAppEquipe(ator: Sessao) {
  if (ator.papel !== "DONO") throw proibido();
  const [usuarios, pessoas, acessos] = await Promise.all([
    db.usuario.findMany({ where: { papel: { not: "CLIENTE" } }, select: usuarioSelect, orderBy: { nome: "asc" } }),
    db.checklistPessoa.findMany({ where: { funcao: "DIARISTA" }, select: pessoaSelect, orderBy: { nome: "asc" } }),
    db.acessoWhatsAppEquipe.findMany(),
  ]);
  const dto = (tipo: Ref["tipo"], p: { id: string; nome: string; telefone: string }, perfil: PerfilWhatsApp, apto: boolean) => {
    const telefone = normalizar(p.telefone);
    const a = acessos.find(a => (tipo === "usuario" ? a.usuarioId : a.pessoaId) === p.id);
    return { tipo, id: p.id, nome: p.nome, perfil, telefone, apto: apto && numeroAceito(telefone), ativo: !!a?.ativo && a.telefone === telefone };
  };
  return [
    ...usuarios.flatMap(u => u.papel === "CLIENTE" ? [] : [dto("usuario", u, u.papel, u.ativo && !!u.telefoneVerificadoEm && (u.papel !== "BARBEIRO" || u.barbeiro?.ativo === true))]),
    ...pessoas.map(p => dto("limpeza", p, "LIMPEZA", p.ativo)),
  ];
}

export async function salvarAcessoWhatsAppEquipe(ator: Sessao, ref: Ref, ativo: boolean) {
  if (ator.papel !== "DONO") throw proibido();
  return db.$transaction(async tx => {
    const chave = ref.tipo === "usuario" ? { usuarioId: ref.id } : { pessoaId: ref.id };
    const refPessoa = { usuarioId: chave.usuarioId ?? null, pessoaId: chave.pessoaId ?? null };
    const t = await titular(refPessoa, tx);
    const anterior = await tx.acessoWhatsAppEquipe.findUnique({ where: chave });
    if (!ativo && !anterior) return;
    if (ativo && (!t?.apto || !numeroAceito(t.telefone))) {
      throw new ErroNegocio("Confira o cadastro ativo e a verificação do número antes de liberar este acesso.", 409);
    }
    const telefone = ativo ? t!.telefone : anterior!.telefone;
    for (const numero of [...new Set([telefone, anterior?.telefone ?? telefone])].sort()) await travarNumero(tx, numero);
    const atual = await tx.acessoWhatsAppEquipe.findUnique({ where: chave });
    if (ativo) {
      const tAgora = await titular(refPessoa, tx);
      if (!tAgora?.apto || tAgora.telefone !== telefone) throw new ErroNegocio("O cadastro mudou. Atualize o painel e confira o número.", 409);
    } else if (!atual || atual.telefone !== telefone) {
      throw new ErroNegocio("O cadastro mudou. Atualize o painel e tente de novo.", 409);
    }
    if (atual && atual.ativo === ativo && atual.telefone === telefone) return;
    const outro = await tx.acessoWhatsAppEquipe.findUnique({ where: { telefone }, select: { id: true } });
    if (outro && outro.id !== atual?.id) throw new ErroNegocio("Este número já está vinculado a outra pessoa da equipe.", 409);
    const alterado: AcessoWhatsAppEquipe = await tx.acessoWhatsAppEquipe.upsert({
      where: chave, create: { ...chave, telefone, ativo }, update: { ativo, telefone, revisao: { increment: 1 } },
    });
    await auditar(tx, ator.usuarioId, ativo ? "ativar_whatsapp_equipe" : "desativar_whatsapp_equipe", "acesso_whatsapp_equipe", alterado.id, {
      cadastro: ref.id, perfil: t?.perfil ?? null, finalTelefone: telefone.slice(-4),
    });
  });
}

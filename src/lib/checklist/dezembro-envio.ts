import { dataLocal, minutosLocal } from "@/lib/agenda/tempo";
import { Prisma } from "@prisma/client";
import { EQUIPE } from "@/lib/auth/sessao";
import { atendimentosValidos } from "./dezembro-turno";
import { CAMPEONATO_ID } from "@/lib/campeonato/campanha";
import { db } from "@/lib/db";
import { urlPainel } from "@/lib/dominios";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { recursoPiloto } from "@/lib/whatsapp/piloto-regras";
import { recusouMensagensWhatsApp } from "@/lib/whatsapp/preferencia";
import { testeEquipeAtivo } from "@/lib/whatsapp/teste-equipe";
import { CAMPANHA_CHECKLIST_DEZEMBRO, chaveChecklistDezembro, dentroDoChecklistDezembro, textoChecklistDezembro } from "./dezembro-regras";
import { hhmmParaMinutos } from "./regras";

export async function reservarChecklistDezembro(pessoaId: string, agora: Date) {
  if (quarentenaRestauracao() || testeEquipeAtivo() || process.env.WHATSAPP_ENVIOS_BLOQUEADOS === "true") return null;
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('whatsapp-piloto',0))`;
    if (recursoPiloto() && (await tx.pilotoEntrevistaWhatsApp.findUnique({ where: { id: 1 }, select: { ativo: true } }))?.ativo !== false) return null;
    const [cfg, checklist] = await Promise.all([
      tx.configuracao.findUnique({ where: { id: 1 }, select: { fuso: true } }),
      tx.checklistConfig.findUnique({ where: { id: 1 }, select: { ativo: true, horaEnvio: true, horaResumo: true } }),
    ]);
    if (!cfg || !checklist?.ativo) return null;
    const data = dataLocal(agora, cfg.fuso);
    const min = minutosLocal(+agora, cfg.fuso);
    if (!dentroDoChecklistDezembro(data) || min < hhmmParaMinutos(checklist.horaEnvio) || min >= hhmmParaMinutos(checklist.horaResumo)) return null;
    const pessoa = await tx.checklistPessoa.findFirst({
      where: { id: pessoaId, ativo: true, funcao: { not: null }, usuario: { ativo: true, papel: { in: EQUIPE }, telefoneVerificadoEm: { not: null } } },
      select: { id: true, nome: true, telefone: true, token: true, barbeiroId: true, usuario: { select: { id: true, telefone: true } } },
    });
    if (!pessoa?.usuario || pessoa.telefone !== pessoa.usuario.telefone || await recusouMensagensWhatsApp(tx, pessoa.telefone)) return null;
    if (!await tx.campeonatoParticipante.findFirst({ where: { campeonatoId: CAMPEONATO_ID, usuarioId: pessoa.usuario.id }, select: { id: true } })) return null;
    if (!await atendimentosValidos(tx, pessoa.barbeiroId, data, cfg.fuso)) return null;
    const itens = await tx.checklistItem.findMany({
      where: { pessoaId, data: new Date(data + "T00:00:00Z"), campanha: CAMPANHA_CHECKLIST_DEZEMBRO, feito: false, retornoEquipe: { equals: Prisma.DbNull } },
      select: { titulo: true }, orderBy: { ordem: "asc" },
    });
    if (!itens.length) return null;
    const [envio] = await tx.checklistEnvio.createManyAndReturn({
      data: { chave: chaveChecklistDezembro(pessoaId, data), ok: false, erro: "Envio iniciado" }, skipDuplicates: true, select: { id: true },
    });
    if (!envio) return null;
    return { id: envio.id, telefone: pessoa.telefone, texto: textoChecklistDezembro({
      nome: pessoa.nome, titulos: itens.map(i => i.titulo), link: `${urlPainel()}/t/${pessoa.token}`,
    }) };
  }, { timeout: 12000 });
}

export async function listasDezembroPendentes(agora: Date) {
  if (quarentenaRestauracao() || testeEquipeAtivo() || process.env.WHATSAPP_ENVIOS_BLOQUEADOS === "true") return [];
  const cfg = await db.configuracao.findUnique({ where: { id: 1 }, select: { fuso: true } });
  if (!cfg) return [];
  const data = dataLocal(agora, cfg.fuso);
  if (!dentroDoChecklistDezembro(data)) return [];
  const c = await db.checklistConfig.findUnique({ where: { id: 1 }, select: { ativo: true, horaEnvio: true, horaResumo: true } });
  const min = minutosLocal(+agora, cfg.fuso);
  if (!c?.ativo || min < hhmmParaMinutos(c.horaEnvio) || min >= hhmmParaMinutos(c.horaResumo)) return [];
  const itens = await db.checklistItem.findMany({
    where: { data: new Date(data + "T00:00:00Z"), campanha: CAMPANHA_CHECKLIST_DEZEMBRO, feito: false,
      pessoa: { ativo: true, usuario: { ativo: true, telefoneVerificadoEm: { not: null } } } },
    select: { pessoaId: true }, distinct: ["pessoaId"],
  });
  const chave = itens.map(i => chaveChecklistDezembro(i.pessoaId, data));
  const enviados = new Set((await db.checklistEnvio.findMany({ where: { chave: { in: chave } }, select: { chave: true } })).map(e => e.chave));
  return itens.filter(i => !enviados.has(chaveChecklistDezembro(i.pessoaId, data))).map(i => i.pessoaId);
}

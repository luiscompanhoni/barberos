import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Prisma } from "@prisma/client";
import type { Sessao } from "@/lib/auth/sessao";
import { auditar } from "@/lib/auditoria";
import { configuracao } from "@/lib/agenda/carregar";
import { somarDias } from "@/lib/agenda/tempo";
import { CAMPEONATO_ID } from "@/lib/campeonato/campanha";
import { atendimentosValidos } from "@/lib/checklist/dezembro-turno";
import { CAMPANHA_CHECKLIST_DEZEMBRO, dentroDoChecklistDezembro } from "@/lib/checklist/dezembro-regras";
import { db } from "@/lib/db";
import { criarReuniao, editarReuniao } from "@/lib/reunioes/servico";
import { z } from "zod";

const titulo = "Dezembro na Black · reunião de preparação";
const planoSchema = z.object({
  campanha: z.literal(CAMPANHA_CHECKLIST_DEZEMBRO), inicio: z.literal("2026-12-01"), fim: z.literal("2026-12-31"),
  datasFechadas: z.tuple([z.literal("2026-12-25")]),
  equipe: z.array(z.object({ usuario: z.string().min(2), tipo: z.enum(["barbeiro", "recepcao"]) })).length(6),
  barbeiro: z.array(z.string().trim().min(2).max(120)).length(5),
  recepcao: z.array(z.string().trim().min(2).max(120)).length(5),
});

async function autor(): Promise<Sessao> {
  const donos = await db.usuario.findMany({ where: { ativo: true, papel: "DONO", nome: "Ygor Bonfort" },
    select: { id: true, papel: true, nome: true, barbeiro: { select: { id: true } } } });
  if (donos.length !== 1) throw new Error("Não foi possível identificar um único dono para a operação.");
  const [dono] = donos;
  return { usuarioId: dono.id, papel: dono.papel, nome: dono.nome, barbeiroId: dono.barbeiro?.id ?? null, clienteId: null };
}

async function prepararReuniao(conteudo: string) {
  const s = await autor();
  const anteriores = await db.reuniao.findMany({ where: { titulo, criadoPorId: s.usuarioId }, select: { id: true, versao: true, conteudo: true } });
  if (anteriores.length > 1) throw new Error("Já existem duas reuniões de dezembro.");
  if (anteriores[0]?.conteudo) {
    if (anteriores[0].conteudo !== conteudo) throw new Error("A reunião já foi editada no BarberOS.");
    return { reuniao: titulo, reutilizada: true };
  }
  const r = anteriores[0] ?? await criarReuniao(s, { titulo, tipo: "SEMANAL", inicio: "2026-11-23", fim: "2026-11-28" });
  const acoes = [
    { id: "dez-escala", texto: "Fechar escala de Natal e virada, incluindo dias 22, 23, 24, 30 e 31.", responsavel: "Ygor", prazo: "2026-12-02" },
    { id: "dez-luzes", texto: "Confirmar equipe, custo, vagas e data do piloto da Segunda das Luzes.", responsavel: "Ygor e Leonel", prazo: "2026-12-04" },
    { id: "dez-indicacao", texto: "Simular crédito de indicação, roleta e comissão no resgate.", responsavel: "Ygor", prazo: "2026-12-04" },
    { id: "dez-campeonato", texto: "Conferir contas, piso e revisor fora das duplas antes da largada.", responsavel: "Ygor e duplas", prazo: "2026-12-06" },
  ].map(a => ({ ...a, barbeiroId: null, concluida: false }));
  await editarReuniao(s, r.id, { versao: r.versao, titulo, conteudo, acoes });
  return { reuniao: titulo, tarefasDeReuniao: acoes.length };
}

function chaveItem(pessoaId: string, data: string, ordem: number) {
  return "dez26-" + createHash("sha256").update(`${pessoaId}|${data}|${ordem}`).digest("hex").slice(0, 27);
}

async function prepararTarefas(entrada: unknown, aplicar: boolean) {
  const plano = planoSchema.parse(entrada);
  const s = await autor();
  const { fuso } = await configuracao();
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('black-checklist-dezembro-2026',0))`;
    const campeonato = await tx.campeonato.findUniqueOrThrow({
      where: { id: CAMPEONATO_ID }, select: { donoUsuarioId: true, participantes: { select: { usuarioId: true } } },
    });
    if (campeonato.donoUsuarioId !== s.usuarioId || campeonato.participantes.length !== 6) throw new Error("Equipe do campeonato divergente.");
    const ids = campeonato.participantes.map(p => p.usuarioId);
    const usuarios = await tx.usuario.findMany({ where: { id: { in: ids }, ativo: true },
      select: { id: true, nome: true, telefone: true, telefoneVerificadoEm: true, barbeiro: { select: { id: true, ativo: true } } } });
    if (usuarios.length !== plano.equipe.length || new Set(plano.equipe.map(p => p.usuario)).size !== 6) throw new Error("Equipe incompleta.");

    const resumo = [];
    const linhas: Prisma.ChecklistItemCreateManyInput[] = [];
    for (const destino of plano.equipe) {
      const u = usuarios.find(u => u.nome === destino.usuario);
      if (!u || (destino.tipo === "barbeiro" ? !u.barbeiro?.ativo : u.barbeiro !== null)) throw new Error("Vínculo de perfil divergente.");
      const pessoas = await tx.checklistPessoa.findMany({ where: { ativo: true, funcao: { not: null },
        OR: [{ usuarioId: u.id }, { usuarioId: null, telefone: u.telefone }] },
        select: { id: true, telefone: true, usuarioId: true, barbeiroId: true } });
      if (pessoas.length !== 1 || pessoas[0].telefone !== u.telefone || pessoas[0].barbeiroId !== (u.barbeiro?.id ?? null)) {
        throw new Error("Vínculo do checklist deve ser conferido.");
      }
      const [p] = pessoas;
      if (aplicar && !p.usuarioId) {
        const v = await tx.checklistPessoa.updateMany({ where: { id: p.id, usuarioId: null, telefone: u.telefone }, data: { usuarioId: u.id } });
        if (v.count !== 1) throw new Error("Alteração concorrente no vínculo.");
      }
      let dias = 0;
      for (let data: string = plano.inicio; data <= plano.fim; data = somarDias(data, 1)) {
        if (!dentroDoChecklistDezembro(data) || !await atendimentosValidos(tx, p.barbeiroId, data, fuso)) continue;
        dias++;
        const tarefas = destino.tipo === "barbeiro" ? plano.barbeiro : plano.recepcao;
        for (const [i, titulo] of tarefas.entries()) {
          linhas.push({ id: chaveItem(p.id, data, i), pessoaId: p.id, titulo, campanha: plano.campanha, data: new Date(data + "T00:00:00Z"),
            pontos: 0, ordem: 100 + i });
        }
      }
      resumo.push({ equipe: u.nome, dias, whatsappVerificado: !!u.telefoneVerificadoEm });
    }
    let criadas = 0;
    if (aplicar) {
      const r = await tx.checklistItem.createMany({ data: linhas, skipDuplicates: true });
      criadas = r.count;
      const total = await tx.checklistItem.count({ where: { campanha: plano.campanha, id: { in: linhas.map(l => l.id!) } } });
      if (total !== linhas.length) throw new Error("As tarefas preparadas não batem com o calendário.");
      if (criadas) await auditar(tx, s.usuarioId, "checklist_dezembro_preparar", "checklist_campanha", plano.campanha,
        { inicio: plano.inicio, fim: plano.fim, criadas, pessoas: resumo.length });
    }
    return { aplicar, itens: linhas.length, criadas, resumo };
  }, { timeout: 60000 });
}

async function principal() {
  if (process.env.BARBEROS_OPERACAO_DEZEMBRO !== "BLACK_DEZEMBRO_2026") throw new Error("Operação explicitamente selecionada no ambiente.");
  const [acao, arquivo] = process.argv.slice(2);
  const conteudo = readFileSync(arquivo, "utf8").trim();
  if (acao === "reuniao") {
    if (conteudo.length < 300 || conteudo.length > 12000) throw new Error("Conteúdo da reunião inválido.");
    console.log(JSON.stringify(await prepararReuniao(conteudo)));
  } else if (acao === "planejar" || acao === "aplicar") {
    console.log(JSON.stringify(await prepararTarefas(JSON.parse(conteudo), acao === "aplicar")));
  } else throw new Error("Selecione reunião, planejamento ou aplicação.");
}

principal().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.$disconnect());

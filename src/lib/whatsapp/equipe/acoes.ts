import { randomBytes } from "node:crypto";
import { Prisma, type ComandoWhatsAppEquipe, type EstadoComandoWhatsAppEquipe } from "@prisma/client";
import { alterarStatus, criarAgendamento } from "@/lib/agenda/agendamentos";
import { auditar } from "@/lib/auditoria";
import { db } from "@/lib/db";
import { ErroNegocio, proibido } from "@/lib/erros";
import { identidadeWhatsAppEquipe, type IdentidadeWhatsAppEquipe } from "./acessos";
import { mudarBloqueioProprio } from "./agenda";
import { avisarEquipe } from "./avisos";
import { acaoEquipe, type AcaoEquipe } from "./comandos";
import { permiteNoWhatsApp } from "./permissoes";
import { clienteDaAcao, type PreviaEquipe } from "./preparar";

type Tx = Prisma.TransactionClient;

export async function guardarPrevia(i: IdentidadeWhatsAppEquipe, previa: PreviaEquipe) {
  const dados = acaoEquipe.parse(previa.dados);
  if (!i.sessao || !permiteNoWhatsApp(i.perfil, dados.tipo)) throw proibido();
  const usuarioId = i.sessao.usuarioId;
  const cmd = await db.$transaction(async tx => {
    const c = await tx.comandoWhatsAppEquipe.create({
      data: {
        acessoId: i.acessoId, revisaoAcesso: i.revisao, sessaoVersao: i.sessao!.sessaoVersao ?? 0, papel: i.perfil, codigo: randomBytes(4).toString("hex").toUpperCase(),
        dados, clienteTelefone: previa.clienteTelefone, agendamentoId: "agendamentoId" in dados ? dados.agendamentoId : undefined,
        expiraEm: new Date(Date.now() + 10 * 60_000),
      },
      select: { id: true, codigo: true },
    });
    await auditar(tx, usuarioId, "whatsapp_comando_solicitado", "whatsapp_comando_equipe", c.id, { codigo: c.codigo, ...dados });
    return c;
  });
  return `${previa.resumo}\n\nSe estiver certo, responde CONFIRMAR ${cmd.codigo} em até 10 minutos.`;
}

export async function identidadeDaAcao(cmd: ComandoWhatsAppEquipe, acao: AcaoEquipe, tx: Tx = db) {
  const acesso = await tx.acessoWhatsAppEquipe.findUnique({ where: { id: cmd.acessoId }, select: { telefone: true } });
  const i = acesso && await identidadeWhatsAppEquipe(acesso.telefone, tx);
  if (!i?.sessao || i.acessoId !== cmd.acessoId || i.revisao !== cmd.revisaoAcesso || (i.sessao.sessaoVersao ?? 0) !== cmd.sessaoVersao || i.perfil !== cmd.papel || !permiteNoWhatsApp(i.perfil, acao.tipo)) throw proibido();
  return { ...i, sessao: i.sessao };
}

export async function reservarConfirmacao(codigo: string, i: IdentidadeWhatsAppEquipe) {
  return db.$transaction(async tx => {
    const cmd = await tx.comandoWhatsAppEquipe.findUnique({ where: { codigo } });
    if (!cmd || cmd.acessoId !== i.acessoId) throw new ErroNegocio("Esse código não tem um pedido teu pendente.");
    const dados = acaoEquipe.parse(cmd.dados);
    const atual = await identidadeDaAcao(cmd, dados, tx);
    if (cmd.estado !== "CONFIRMACAO_EQUIPE" || +cmd.expiraEm <= Date.now()) throw new ErroNegocio("Esse pedido já foi confirmado ou venceu. Confere antes de tentar de novo.");
    const estado: EstadoComandoWhatsAppEquipe = dados.tipo === "propor_remarcacao" ? "EM_ENVIO" : "EXECUTANDO";
    try {
      const { count } = await tx.comandoWhatsAppEquipe.updateMany({
        where: { id: cmd.id, estado: "CONFIRMACAO_EQUIPE", expiraEm: { gt: new Date() } }, data: { estado },
      });
      if (!count) throw new ErroNegocio("Esse pedido já foi processado ou venceu.");
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ErroNegocio("Esse cliente já tem uma proposta de remarcação em andamento.");
      throw e;
    }
    await auditar(tx, atual.sessao.usuarioId, "whatsapp_comando_confirmado", "whatsapp_comando_equipe", cmd.id, { codigo, ...dados });
    return { cmd: { ...cmd, estado }, dados };
  });
}

export const esperado = (a: Extract<AcaoEquipe, { tipo: "propor_remarcacao" | "cancelar" }>) => ({
  clienteId: a.clienteId, barbeiroId: a.barbeiroId, inicio: new Date(a.original), fim: new Date(a.fimOriginal),
});

export async function finalizarComando(
  tx: Tx, cmd: ComandoWhatsAppEquipe, de: EstadoComandoWhatsAppEquipe, para: EstadoComandoWhatsAppEquipe, detalhes: Prisma.InputJsonObject = {},
) {
  const { count } = await tx.comandoWhatsAppEquipe.updateMany({ where: { id: cmd.id, estado: de }, data: { estado: para } });
  if (!count) return false;
  const a = await tx.acessoWhatsAppEquipe.findUnique({ where: { id: cmd.acessoId }, select: { usuarioId: true } });
  await auditar(tx, a?.usuarioId ?? null, `whatsapp_comando_${para.toLowerCase()}`, "whatsapp_comando_equipe", cmd.id, { codigo: cmd.codigo, ...detalhes });
  await avisarEquipe(tx, cmd, para);
  return true;
}

export function concluirComando(
  cmd: ComandoWhatsAppEquipe, de: EstadoComandoWhatsAppEquipe, para: EstadoComandoWhatsAppEquipe, detalhes?: Prisma.InputJsonObject,
) {
  return db.$transaction(tx => finalizarComando(tx, cmd, de, para, detalhes));
}

export async function executarMudancaEquipe(cmd: ComandoWhatsAppEquipe, acao: Exclude<AcaoEquipe, { tipo: "propor_remarcacao" }>) {
  const i = await identidadeDaAcao(cmd, acao);
  switch (acao.tipo) {
    case "marcar": {
      await clienteDaAcao(acao.clienteId);
      const inicio = new Date(acao.inicio);
      if (+inicio <= Date.now()) throw new ErroNegocio("O horário informado já passou.");
      const c = await criarAgendamento({
        cliente: { id: acao.clienteId }, barbeiroId: acao.barbeiroId, servicoId: acao.servicoId, inicio,
        duracaoEsperadaMin: acao.duracao, origem: "RECEPCAO",
      }, i.sessao);
      await concluirComando(cmd, "EXECUTANDO", "CONCLUIDO", { agendamentoId: c.id });
      return "Marquei e registrei na agenda.";
    }
    case "cancelar":
      await alterarStatus(acao.agendamentoId, "CANCELADO", i.sessao, undefined, esperado(acao));
      break;
    case "bloquear":
    case "liberar":
      await mudarBloqueioProprio(i, acao);
      break;
  }
  await concluirComando(cmd, "EXECUTANDO", "CONCLUIDO");
  return acao.tipo === "cancelar" ? "Cancelei o atendimento informado." : acao.tipo === "bloquear" ? "Bloqueei o intervalo na tua agenda." : "Liberei o intervalo na tua agenda.";
}

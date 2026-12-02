import type { ComandoWhatsAppEquipe, EstadoComandoWhatsAppEquipe, Prisma } from "@prisma/client";
import { auditar } from "@/lib/auditoria";
import { db } from "@/lib/db";
import { publicarNotificacao } from "@/lib/notificacoes/caixa";

const motivo: Partial<Record<EstadoComandoWhatsAppEquipe, string>> = {
  CONCLUIDO: "O cliente aceitou e a remarcação foi feita.",
  RECUSADO: "O cliente recusou a proposta. O horário original foi mantido.",
  EXPIRADO: "A proposta venceu sem aceite. O horário original foi mantido.",
  FALHOU: "A remarcação não foi concluída. Confira a agenda e o histórico no painel.",
};

export async function avisarEquipe(tx: Prisma.TransactionClient, comando: ComandoWhatsAppEquipe, estado: EstadoComandoWhatsAppEquipe) {
  const acesso = await tx.acessoWhatsAppEquipe.findUnique({ where: { id: comando.acessoId }, select: { usuarioId: true } });
  const texto = motivo[estado];
  if (!acesso?.usuarioId || !texto || !comando.clienteTelefone) return;
  await publicarNotificacao({
    usuarioId: acesso.usuarioId, categoria: "REMARCACAO_EQUIPE", chave: `remarcacao:${comando.id}:${estado}`,
    titulo: `Remarcação ${comando.codigo}`, corpo: texto, href: "/notificacoes",
    dados: { codigo: comando.codigo },
  }, tx);
}

export async function expirarComandosEquipe(agora = new Date()) {
  const pendentes = ["CONFIRMACAO_EQUIPE", "EM_ENVIO", "AGUARDANDO_CLIENTE"] as const;
  const vencidos = await db.comandoWhatsAppEquipe.findMany({
    where: { OR: [
      { estado: { in: [...pendentes] }, expiraEm: { lte: agora } },
      { estado: "EXECUTANDO", atualizadoEm: { lte: new Date(+agora - 5 * 60_000) } },
    ] },
    orderBy: { atualizadoEm: "asc" }, take: 60,
  });
  for (const cmd of vencidos) {
    await db.$transaction(async tx => {
      const fim = cmd.estado === "EM_ENVIO" || cmd.estado === "EXECUTANDO" ? "FALHOU" : "EXPIRADO";
      const { count } = await tx.comandoWhatsAppEquipe.updateMany({
        where: { id: cmd.id, estado: cmd.estado, atualizadoEm: cmd.atualizadoEm }, data: { estado: fim },
      });
      if (!count) return;
      const acesso = await tx.acessoWhatsAppEquipe.findUnique({ where: { id: cmd.acessoId }, select: { usuarioId: true } });
      await auditar(tx, acesso?.usuarioId ?? null, "whatsapp_comando_prazo_encerrado", "whatsapp_comando_equipe", cmd.id, { codigo: cmd.codigo, etapa: cmd.estado, resultado: fim });
      if (cmd.estado !== "CONFIRMACAO_EQUIPE") await avisarEquipe(tx, cmd, fim);
    });
  }
}

import type { Prisma } from "@prisma/client";
import { validarEncaixe, travarBarbeiro } from "@/lib/agenda/agendamentos";
import { configuracao, STATUS_ATIVOS } from "@/lib/agenda/carregar";
import { validarCadeira } from "@/lib/agenda/cadeiras";
import { validarHorarioCliente } from "@/lib/agenda/cliente-conflitos";
import { auditar } from "@/lib/auditoria";
import { db } from "@/lib/db";
import { ErroNegocio, proibido } from "@/lib/erros";
import { publicar } from "@/lib/eventos";
import type { IdentidadeWhatsAppEquipe } from "./acessos";
import { permiteNoWhatsApp } from "./permissoes";

export const marcados = ["MARCADO", "CONFIRMADO"] as const;
export const formatarHorario = (instante: Date, fuso: string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: fuso, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(instante);

export async function checarVaga(p: {
  barbeiroId: string; clienteId: string; inicio: Date; duracao: number; cadeiraId: string | null; ignorar?: string;
}) {
  if (+p.inicio <= Date.now()) throw new ErroNegocio("Escolha um horário futuro.");
  const cfg = await configuracao();
  const int = { inicio: +p.inicio, fim: +p.inicio + p.duracao };
  return db.$transaction(async tx => {
    await validarEncaixe(tx, p.barbeiroId, int, { fuso: cfg.fuso, intervaloEntreClientes: cfg.intervaloEntreClientes, ignorarAgendamentoId: p.ignorar });
    await validarHorarioCliente(tx, p.clienteId, int, p.ignorar ? [p.ignorar] : []);
    await validarCadeira(tx, p.cadeiraId, int, p.ignorar, cfg.intervaloEntreClientes);
  });
}

export async function mudarBloqueioProprio(
  identidade: IdentidadeWhatsAppEquipe,
  p: { tipo: "bloquear" | "liberar"; barbeiroId: string; inicio: string; fim: string; bloqueioId?: string },
) {
  const s = identidade.sessao;
  if (!permiteNoWhatsApp(identidade.perfil, p.tipo) || !s?.barbeiroId || s.barbeiroId !== p.barbeiroId) throw proibido();
  const inicio = new Date(p.inicio);
  const fim = new Date(p.fim);
  if (+inicio <= Date.now() || fim <= inicio) throw new ErroNegocio("Escolha um intervalo futuro, com fim depois do início.");
  await db.$transaction(async tx => {
    await travarBarbeiro(tx, p.barbeiroId);
    if (p.tipo === "liberar") {
      const { count } = await tx.bloqueio.deleteMany({ where: { id: p.bloqueioId, barbeiroId: p.barbeiroId, criadoPorId: s.usuarioId, inicio, fim } });
      if (count !== 1) throw new ErroNegocio("Esse bloqueio não está mais disponível para liberar.", 409);
      await auditar(tx, s.usuarioId, "whatsapp_liberar_agenda", "bloqueio", p.bloqueioId!, { inicio: p.inicio, fim: p.fim });
      return;
    }
    await conferirBloqueioLivre(tx, p.barbeiroId, inicio, fim);
    const b = await tx.bloqueio.create({ data: { barbeiroId: p.barbeiroId, inicio, fim, criadoPorId: s.usuarioId, motivo: "Bloqueio pelo WhatsApp" } });
    await auditar(tx, s.usuarioId, "whatsapp_bloquear_agenda", "bloqueio", b.id, { inicio: p.inicio, fim: p.fim });
  });
  publicar({ tipo: "agenda", barbeiroIds: [p.barbeiroId], datas: [] });
}

export async function conferirBloqueioLivre(b: Prisma.TransactionClient, barbeiroId: string, inicio: Date, fim: Date) {
  const intervalo = { barbeiroId, inicio: { lt: fim }, fim: { gt: inicio } };
  const [agenda, bloqueio] = await Promise.all([
    b.agendamento.findFirst({ where: { ...intervalo, status: { in: [...STATUS_ATIVOS] } }, select: { id: true } }),
    b.bloqueio.findFirst({ where: intervalo, select: { id: true } }),
  ]);
  if (agenda || bloqueio) throw new ErroNegocio("Esse intervalo tem um atendimento ou bloqueio. Nenhum horário foi alterado.", 409);
}

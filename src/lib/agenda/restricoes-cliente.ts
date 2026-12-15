import type { Configuracao, Prisma } from "@prisma/client";
import { auditar } from "@/lib/auditoria";
import { db } from "@/lib/db";
import { ErroNegocio, naoEncontrado } from "@/lib/erros";
import { configuracao } from "./carregar";
import { travarClienteAgenda } from "./cliente-identidade";

const ACAO = "liberar_acesso_total";
type RegrasFaltas = Pick<Configuracao, "limiteFaltas" | "janelaFaltasDias">;
export type RestricaoCliente = { tipo: "limite_cliente" | "limite_faltas"; mensagem: string };

async function restricaoFaltas(clienteId: string, cfg: RegrasFaltas, c: Prisma.TransactionClient): Promise<RestricaoCliente | null> {
  if (cfg.limiteFaltas <= 0) return null;
  const ultima = await c.auditoria.findFirst({
    where: { entidade: "cliente", entidadeId: clienteId, acao: ACAO },
    orderBy: { criadoEm: "desc" }, select: { criadoEm: true },
  });
  // A liberação não expira. Só faltas posteriores ao marco e dentro da janela voltam a contar.
  const janela = new Date(Date.now() - cfg.janelaFaltasDias * 86_400_000);
  const marco = ultima && ultima.criadoEm > janela ? ultima.criadoEm : janela;
  const faltas = await c.agendamento.count({
    where: { clienteId, adicionalDeId: null, status: "FALTOU", inicio: { gt: marco } },
  });
  if (faltas < cfg.limiteFaltas) return null;
  return {
    tipo: "limite_faltas",
    mensagem: `Como tivemos ${faltas} faltas nos últimos ${cfg.janelaFaltasDias} dias, esse horário precisa ser marcado com a equipe.`,
  };
}

export async function checarFaltas(clienteId: string, cfg: RegrasFaltas) {
  const restricao = await restricaoFaltas(clienteId, cfg, db);
  if (restricao) throw new ErroNegocio(restricao.mensagem, 422, restricao.tipo);
}

export async function restricoesDoCliente(clienteId: string, cfg: Configuracao, c: Prisma.TransactionClient = db) {
  const [futuros, faltas] = await Promise.all([
    c.agendamento.count({
      where: { clienteId, adicionalDeId: null, status: { in: ["MARCADO", "CONFIRMADO"] }, fim: { gt: new Date() } },
    }),
    restricaoFaltas(clienteId, cfg, c),
  ]);
  const restricoes: RestricaoCliente[] = [];
  if (futuros >= cfg.maxAgendamentosCliente) restricoes.push({
    tipo: "limite_cliente",
    mensagem: `Você já tem ${futuros} horário(s) marcado(s). Para marcar outro, cancele ou aguarde o próximo atendimento.`,
  });
  if (faltas) restricoes.push(faltas);
  return restricoes;
}

export async function consultarRestricoes(clienteId: string) {
  const cliente = await db.cliente.findUnique({ where: { id: clienteId }, select: { excluidoEm: true } });
  if (!cliente || cliente.excluidoEm) throw naoEncontrado("Cliente ativo");
  return restricoesDoCliente(clienteId, await configuracao());
}

export function liberarAcessoCliente(clienteId: string, usuarioId: string, motivo?: string) {
  return db.$transaction(async tx => {
    await travarClienteAgenda(tx, clienteId);
    const restricoes = await restricoesDoCliente(clienteId, await configuracao(tx), tx);
    if (!restricoes.some(r => r.tipo === "limite_faltas")) {
      throw new ErroNegocio("Não há restrição por faltas para liberar.", 409, "sem_restricao_faltas");
    }
    await auditar(tx, usuarioId, ACAO, "cliente", clienteId, { motivo: motivo || null });
    return restricoes.filter(r => r.tipo !== "limite_faltas");
  });
}

import { configuracao, limitesDoDia } from "@/lib/agenda/carregar";
import { dataLocal, dataParaColuna, instanteLocal, minParaHhmm, minutosLocal, somarDias } from "@/lib/agenda/tempo";
import { db } from "@/lib/db";
import { ErroNegocio, proibido } from "@/lib/erros";
import { indicadoresDoNegocio } from "@/lib/indicadores/negocio";
import { resolverPeriodo } from "@/lib/indicadores/periodo";
import { relatorioComissoes } from "@/lib/rh/comissoes";
import type { IdentidadeWhatsAppEquipe } from "./acessos";
import type { CompetenciaEquipe, PedidoEquipe } from "./comandos";
import { resolverDia } from "./comandos";
import { permiteNoWhatsApp } from "./permissoes";

type Consulta = Extract<PedidoEquipe, { tipo: "agenda_propria" | "agenda_todos" | "comissao_propria" | "checklist" | "indicadores" | "estoque" | "relatorios" }>;
const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brl = (centavos: number) => moeda.format(centavos / 100);

export function periodoDaConsultaEquipe(competencia: CompetenciaEquipe | undefined, fuso: string, agora = Date.now()) {
  if (!competencia) return { periodo: resolverPeriodo("mes", fuso, agora), referencia: "neste mês" };
  const hoje = dataLocal(agora, fuso);
  const anoAtual = Number(hoje.slice(0, 4));
  const mesAtual = Number(hoje.slice(5, 7));
  const ano = competencia.ano ?? (competencia.mes > mesAtual ? anoAtual - 1 : anoAtual);
  if (ano > anoAtual || (ano === anoAtual && competencia.mes > mesAtual)) throw new ErroNegocio("Esse mês ainda não começou. Qual período tu quer consultar?");
  const ultimaData = new Date(Date.UTC(ano, competencia.mes, 0)).toISOString().slice(0, 10);
  const instante = Math.min(agora, instanteLocal(ultimaData, 720, fuso));
  const nome = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: fuso }).format(instante);
  return { periodo: resolverPeriodo("mes", fuso, instante), referencia: `em ${nome}` };
}

export async function consultarPeloWhatsApp(p: Consulta, a: IdentidadeWhatsAppEquipe) {
  if (!permiteNoWhatsApp(a.perfil, p.tipo)) throw proibido();
  const { fuso } = await configuracao();
  const hoje = dataLocal(Date.now(), fuso);

  if (p.tipo === "agenda_propria" || p.tipo === "agenda_todos") {
    const proprio = p.tipo === "agenda_propria";
    const barbeiroId = a.sessao?.barbeiroId;
    if (proprio && !barbeiroId) throw proibido();
    const data = resolverDia(p.dia, fuso);
    const dia = limitesDoDia(data, fuso);
    const ags = await db.agendamento.findMany({
      where: { inicio: { gte: new Date(dia.inicio), lt: new Date(dia.fim) }, status: { notIn: ["CANCELADO", "FALTOU"] }, adicionalDeId: null,
        ...(proprio ? { barbeiroId: barbeiroId! } : {}) },
      orderBy: { inicio: "asc" },
      select: { inicio: true, cliente: { select: { nome: true } }, servico: { select: { nome: true } }, barbeiro: { select: { nome: true } } },
    });
    const linhas = ags.map(x => `${minParaHhmm(minutosLocal(x.inicio, fuso))} · ${x.cliente.nome} · ${x.servico.nome}${proprio ? "" : ` · ${x.barbeiro.nome}`}`);
    return linhas.length ? `Agenda de ${data}\n${linhas.join("\n")}` : `Sem atendimentos pra ${data}.`;
  }

  if (p.tipo === "checklist") {
    if (!a.pessoaId) return "Teu checklist ainda não está vinculado ao cadastro.";
    const itens = await db.checklistItem.findMany({
      where: { pessoaId: a.pessoaId, data: dataParaColuna(hoje) }, orderBy: [{ horario: "asc" }, { ordem: "asc" }], take: 30,
      select: { titulo: true, horario: true, feito: true },
    });
    return itens.length ? `Teu checklist de hoje\n${itens.map(x => `${x.feito ? "✓" : "○"} ${x.titulo}${x.horario ? ` · ${x.horario}` : ""}`).join("\n")}` : "Ainda não há tarefas no teu checklist de hoje.";
  }

  if (p.tipo === "comissao_propria") {
    const barbeiroId = a.sessao?.barbeiroId;
    if (!barbeiroId) throw proibido();
    const primeiro = `${hoje.slice(0, 8)}01`;
    const proximo = new Date(`${primeiro}T00:00:00Z`);
    proximo.setUTCMonth(proximo.getUTCMonth() + 1);
    const rel = await relatorioComissoes(primeiro, somarDias(proximo.toISOString().slice(0, 10), -1), barbeiroId);
    const linha = rel.barbeiros.find(b => b.barbeiroId === barbeiroId);
    return `Tua comissão de ${hoje.slice(0, 7)} é ${brl(linha?.total ?? 0)}${linha?.fonte === "RETRATO_FECHADO" ? " na apuração fechada" : " na apuração atual"}.`;
  }

  if (p.tipo === "estoque") {
    const produtos = await db.produto.findMany({
      where: { ativo: true }, orderBy: [{ estoque: "asc" }, { nome: "asc" }], take: 25,
      select: { nome: true, estoque: true, estoqueMinimo: true, unidade: true },
    });
    return produtos.length ? `Saldos do estoque\n${produtos.map(x => `${x.nome} · ${x.estoque} ${x.unidade}${x.estoque <= x.estoqueMinimo ? " (estoque baixo)" : ""}`).join("\n")}` : "Nenhum produto ativo no estoque.";
  }

  const { periodo, referencia } = periodoDaConsultaEquipe("competencia" in p ? p.competencia : undefined, fuso);
  const r = await indicadoresDoNegocio(periodo);
  if (p.tipo === "relatorios" && p.foco === "faturamento") return `A Black registrou ${brl(r.atual.receita.total)} de receita ${referencia}.`;
  const resumo = `${r.atual.atendimentos} atendimentos, ${r.atual.clientesUnicos} clientes atendidos, ${r.atual.faltas} faltas e ${brl(r.atual.receita.total)} de receita`;
  return p.tipo === "indicadores"
    ? `A Black registrou ${resumo} ${referencia}.`
    : `Resumo da Black ${referencia}\nAtendimentos concluídos: ${r.atual.atendimentos}\nReceita registrada: ${brl(r.atual.receita.total)}\nAgendamentos criados: ${r.agenda.criados}\nCancelamentos: ${r.agenda.cancelados}`;
}

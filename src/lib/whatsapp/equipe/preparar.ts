import { configuracao, limitesDoDia, servicoDoBarbeiro } from "@/lib/agenda/carregar";
import { db } from "@/lib/db";
import { ErroNegocio, proibido } from "@/lib/erros";
import { telefoneCanonico } from "@/lib/whatsapp/webhook";
import { checarVaga, conferirBloqueioLivre, formatarHorario, marcados } from "./agenda";
import type { IdentidadeWhatsAppEquipe } from "./acessos";
import { horarioDoComando, normalizarComando, resolverDia, type AcaoEquipe, type PedidoEquipe } from "./comandos";
import { permiteNoWhatsApp } from "./permissoes";

type Mutacao = Extract<PedidoEquipe, { tipo: AcaoEquipe["tipo"] }>;
export const CODIGO_ESCLARECIMENTO_EQUIPE = "esclarecer_pedido_equipe";
export type PreviaEquipe = { dados: AcaoEquipe; resumo: string; clienteTelefone?: string };

const seletorCliente = { nome: true, telefone: true, aceitaMensagens: true, id: true } as const;
const rotulo = (c: { nome: string; telefone: string }) => `${c.nome} (final ${c.telefone.slice(-4)})`;

async function clienteDoPedido(termo: string) {
  const partes = /^(.{2,90}?)(?: final (\d{4}))?$/.exec(termo);
  if (!partes) throw new ErroNegocio("Informe o nome do cliente. Se precisar, acrescente «final» e os quatro últimos dígitos.");
  const nome = partes[1].trim();
  const final = partes[2] ?? null;
  const clientes = await db.$queryRaw<{ id: string; nome: string; telefone: string; aceitaMensagens: boolean }[]>`
    SELECT id, nome, telefone, "aceitaMensagens" FROM clientes
    WHERE "excluidoEm" IS NULL
      AND position(${nome} IN translate(lower(nome), 'áàãâäéèêëíìîïóòõôöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')) > 0
      AND (${final}::text IS NULL OR right(telefone, 4) = ${final}::text)
    ORDER BY nome, id LIMIT 6`;
  if (clientes.length === 1) return clientes[0];
  if (!clientes.length) throw new ErroNegocio("Não encontrei esse cliente. Confere o nome e tenta de novo.");
  throw new ErroNegocio(`Qual cliente? ${clientes.map(rotulo).join("; ")}. Me manda só os quatro últimos dígitos do telefone correto.`, 422, CODIGO_ESCLARECIMENTO_EQUIPE);
}

async function obterHorarioOriginal(clienteId: string, fuso: string, dia?: string, hora?: string) {
  const janela = dia && limitesDoDia(resolverDia(dia, fuso), fuso);
  const ags = await db.agendamento.findMany({
    where: {
      clienteId, adicionalDeId: null, status: { in: [...marcados] },
      inicio: hora && dia ? horarioDoComando(dia, hora, fuso) : {
        gt: new Date(), ...(janela ? { gte: new Date(janela.inicio), lt: new Date(janela.fim) } : {}),
      },
    },
    select: {
      id: true, inicio: true, fim: true, barbeiroId: true, cadeiraId: true,
      barbeiro: { select: { nome: true, ativo: true } },
      adicionais: { where: { status: { not: "CANCELADO" } }, take: 1, select: { id: true } },
    },
    orderBy: { inicio: "asc" }, take: 5,
  });
  if (!ags.length) throw new ErroNegocio("Não encontrei um horário futuro desse cliente.");
  if (ags.length > 1) throw new ErroNegocio(`Qual atendimento? ${ags.map(a => `${formatarHorario(a.inicio, fuso)} com ${a.barbeiro.nome}`).join("; ")}. Qual é o dia e o horário da reserva que tu quer alterar?`, 422, CODIGO_ESCLARECIMENTO_EQUIPE);
  if (ags[0].inicio <= new Date()) throw new ErroNegocio("Esse atendimento já começou. Confere pelo painel.");
  return ags[0];
}

export async function prepararAcaoEquipe(p: Mutacao, identidade: IdentidadeWhatsAppEquipe): Promise<PreviaEquipe> {
  if (!permiteNoWhatsApp(identidade.perfil, p.tipo) || !identidade.sessao) throw proibido();
  const { fuso, janelaAgendamentoDias } = await configuracao();
  const prazo = new Date(Date.now() + Math.max(1, janelaAgendamentoDias) * 86400_000);
  if ("fim" in p) {
    const { barbeiroId, usuarioId } = identidade.sessao;
    if (!barbeiroId) throw proibido();
    const inicio = horarioDoComando(p.dia, p.hora, fuso);
    const fim = horarioDoComando(p.dia, p.fim, fuso);
    if (+inicio <= Date.now() || inicio > prazo || fim <= inicio) throw new ErroNegocio("Escolha um intervalo futuro dentro da janela da agenda.");
    const intervalo = { barbeiroId, inicio: inicio.toISOString(), fim: fim.toISOString() };
    const resumo = `${p.tipo === "bloquear" ? "Bloquear" : "Liberar"} tua agenda em ${formatarHorario(inicio, fuso)} até ${formatarHorario(fim, fuso)}.`;
    if (p.tipo === "bloquear") {
      await conferirBloqueioLivre(db, barbeiroId, inicio, fim);
      return { dados: { tipo: "bloquear", ...intervalo }, resumo };
    }
    const b = await db.bloqueio.findFirst({ where: { barbeiroId, criadoPorId: usuarioId, inicio, fim }, select: { id: true } });
    if (!b) throw new ErroNegocio("Não encontrei um bloqueio teu com esse intervalo exato.");
    return { dados: { tipo: "liberar", ...intervalo, bloqueioId: b.id }, resumo };
  }
  const c = await clienteDoPedido(p.cliente);
  if (p.tipo === "marcar") {
    const inicio = horarioDoComando(p.dia, p.hora, fuso);
    if (inicio > prazo) throw new ErroNegocio("A data está fora da janela de agendamento.");
    const [profissionais, servicos] = await Promise.all([
      db.barbeiro.findMany({ where: { ativo: true }, select: { id: true, nome: true, cadeiraId: true } }),
      db.servico.findMany({ where: { ativo: true }, select: { id: true, nome: true } }),
    ]);
    const bs = profissionais.filter(x => normalizarComando(x.nome).includes(p.barbeiro));
    const ss = servicos.filter(x => normalizarComando(x.nome).includes(p.servico));
    if (bs.length !== 1 || ss.length !== 1) throw new ErroNegocio("Confere o nome completo do profissional e o nome do serviço.");
    const b = bs[0], s = ss[0];
    const bsServico = await servicoDoBarbeiro(b.id, s.id);
    if (!bsServico) throw new ErroNegocio("Esse profissional não atende esse serviço.");
    const duracao = bsServico.duracaoMin;
    await checarVaga({ barbeiroId: b.id, clienteId: c.id, inicio, duracao: duracao * 60_000, cadeiraId: b.cadeiraId });
    return {
      dados: { tipo: "marcar", barbeiroId: b.id, clienteId: c.id, servicoId: s.id, inicio: inicio.toISOString(), duracao },
      resumo: `Marcar ${s.nome} para ${rotulo(c)} com ${b.nome}, ${formatarHorario(inicio, fuso)}.`,
    };
  }
  const a = await obterHorarioOriginal(c.id, fuso, p.tipo === "cancelar" ? p.dia : p.diaOriginal, p.tipo === "cancelar" ? p.hora : p.horaOriginal);
  const alvo = { clienteId: c.id, barbeiroId: a.barbeiroId, agendamentoId: a.id, original: a.inicio.toISOString(), fimOriginal: a.fim.toISOString() };
  const original = `${rotulo(c)} está agendado para ${formatarHorario(a.inicio, fuso)} com ${a.barbeiro.nome}.`;
  if (p.tipo === "cancelar") return { dados: { tipo: "cancelar", ...alvo }, resumo: `${original} Confirma o cancelamento?` };
  if (a.adicionais.length || !a.barbeiro.ativo) throw new ErroNegocio("Confere esse atendimento no painel antes de propor a mudança.");
  const contato = await db.conversa.findUnique({ where: { telefone: telefoneCanonico(c.telefone) }, select: { recusaAutomaticas: true } });
  if (!c.aceitaMensagens || contato?.recusaAutomaticas) throw new ErroNegocio("O cliente pediu pra não receber mensagens.");
  const inicio = horarioDoComando(p.dia, p.hora, fuso);
  if (inicio > prazo || +inicio === +a.inicio) throw new ErroNegocio("Escolhe outro horário dentro da janela da agenda.");
  await checarVaga({ barbeiroId: a.barbeiroId, clienteId: c.id, inicio, duracao: +a.fim - +a.inicio, cadeiraId: a.cadeiraId, ignorar: a.id });
  return {
    dados: { tipo: "propor_remarcacao", ...alvo, inicio: inicio.toISOString() },
    resumo: `${original}\nNovo horário livre em ${formatarHorario(inicio, fuso)}. O horário atual continua reservado até o cliente aceitar.`,
    clienteTelefone: telefoneCanonico(c.telefone),
  };
}

export async function clienteDaAcao(id: string) {
  const c = await db.cliente.findFirst({ where: { id, excluidoEm: null }, select: seletorCliente });
  if (!c) throw new ErroNegocio("O cadastro do cliente mudou. Faz um novo pedido.", 409);
  return c;
}

export function limiteParaResposta(acao: Extract<AcaoEquipe, { tipo: "propor_remarcacao" }>, agora: Date) {
  return new Date(Math.min(+agora + 86_400_000, +new Date(acao.inicio), +new Date(acao.original)));
}

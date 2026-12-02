import type { ComandoWhatsAppEquipe, Prisma } from "@prisma/client";
import { alterarAgendamento } from "@/lib/agenda/agendamentos";
import { configuracao } from "@/lib/agenda/carregar";
import { auditar } from "@/lib/auditoria";
import { db } from "@/lib/db";
import { ErroNegocio } from "@/lib/erros";
import { publicar } from "@/lib/eventos";
import { dentroJanela24h, enviarTexto, provedorWhatsApp } from "@/lib/whatsapp/canal";
import { obterConversa } from "@/lib/whatsapp/conversas";
import { travarPreferencia } from "@/lib/whatsapp/preferencia";
import { telefoneCanonico } from "@/lib/whatsapp/webhook";
import { concluirComando, esperado, finalizarComando, identidadeDaAcao } from "./acoes";
import { checarVaga, formatarHorario, marcados } from "./agenda";
import { acaoEquipe, lerRespostaRemarcacao, normalizarComando, type AcaoEquipe } from "./comandos";
import { limiteParaResposta } from "./preparar";

type Proposta = Extract<AcaoEquipe, { tipo: "propor_remarcacao" }>;
type Tx = Prisma.TransactionClient;

async function conferirOriginal(tx: Tx, d: Proposta) {
  const a = await tx.agendamento.findFirst({
    where: { id: d.agendamentoId, ...esperado(d), status: { in: [...marcados] }, adicionalDeId: null },
    select: { id: true, cadeiraId: true, inicio: true, fim: true },
  });
  if (!a || a.inicio <= new Date()) throw new ErroNegocio("O horário original mudou. Confere a agenda e faz outro pedido.", 409);
  return a;
}

export async function enviarPropostaEquipe(cmd: ComandoWhatsAppEquipe, d: Proposta) {
  const tel = cmd.clienteTelefone;
  if (!tel) throw new ErroNegocio("A proposta está sem destinatário.");
  const fuso = (await configuracao()).fuso;
  const novo = new Date(d.inicio);
  const original = await conferirOriginal(db, d);
  await checarVaga({ barbeiroId: d.barbeiroId, clienteId: d.clienteId, inicio: novo, duracao: +original.fim - +original.inicio, cadeiraId: original.cadeiraId, ignorar: original.id });
  const c = await obterConversa(tel);
  await db.$transaction(async tx => {
    await travarPreferencia(tx, tel);
    await tx.$queryRaw`SELECT id FROM comandos_whatsapp_equipe WHERE id=${cmd.id} FOR UPDATE`;
    const vigente = await tx.comandoWhatsAppEquipe.findUniqueOrThrow({ where: { id: cmd.id } });
    if (vigente.estado !== "EM_ENVIO" || vigente.expiraEm <= new Date()) throw new ErroNegocio("Essa confirmação venceu.");
    const i = await identidadeDaAcao(vigente, d, tx);
    const atual = await tx.conversa.findUniqueOrThrow({ where: { id: c.id } });
    const cliente = await tx.cliente.findFirst({
      where: { id: d.clienteId, excluidoEm: null }, select: { nome: true, aceitaMensagens: true, telefone: true },
    });
    if (!cliente?.aceitaMensagens || telefoneCanonico(cliente.telefone) !== tel || atual.recusaAutomaticas) throw new ErroNegocio("O cliente recusou mensagens ou o telefone mudou.");
    await conferirOriginal(tx, d);
    if ((atual.whatsappDirect || provedorWhatsApp() === "cloud") && !dentroJanela24h(atual.ultimaEntradaEm)) throw new ErroNegocio("O WhatsApp desse cliente está com a janela de atendimento fechada. Aguarde uma nova mensagem dele.");
    const expiraEm = limiteParaResposta(d, new Date());
    if (expiraEm <= new Date()) throw new ErroNegocio("O horário já passou. Faz outro pedido.");
    const nome = cliente.nome.trim().split(/\s+/)[0];
    const texto = `Oi, ${nome}! Aqui é o Leonel da Black. Teu horário atual é ${formatarHorario(original.inicio, fuso)}. Podemos trocar pra ${formatarHorario(novo, fuso)}?\n\nResponde ACEITO ${cmd.codigo} pra trocar ou RECUSO ${cmd.codigo} pra manter. A proposta vale até ${formatarHorario(expiraEm, fuso)}. Teu horário atual continua reservado até tu aceitar.`;
    const { wamid } = await enviarTexto(atual.waId && telefoneCanonico(atual.waId) === tel ? atual.waId : tel, texto, 0, "ATENDIMENTO", false, atual.whatsappDirect);
    const m = await tx.mensagem.create({ data: { conversaId: atual.id, autor: "BOT", texto, wamid } });
    await tx.conversa.update({ where: { id: atual.id }, data: { atualizadoEm: m.criadoEm } });
    await tx.comandoWhatsAppEquipe.update({ where: { id: cmd.id }, data: { estado: "AGUARDANDO_CLIENTE", expiraEm } });
    await auditar(tx, i.sessao.usuarioId, "whatsapp_proposta_enviada", "whatsapp_comando_equipe", cmd.id, { codigo: cmd.codigo, texto, mensagemId: m.id, expiraEm: expiraEm.toISOString() });
  }, { timeout: 45_000, maxWait: 5_000 });
  publicar({ tipo: "conversa", conversaId: c.id });
  return "Proposta enviada. Vou manter o horário atual até o cliente aceitar e te avisar pelo BarberOS.";
}

async function respostaClienteRemarcacao(telefone: string, texto: string | null, wamid: string, codigoRecusa?: string) {
  const r = codigoRecusa ? { aceitou: false, codigo: codigoRecusa } : lerRespostaRemarcacao(texto);
  if (!r || !wamid) return null;
  const cmd = await db.$transaction(async tx => {
    await travarPreferencia(tx, telefone);
    await tx.$queryRaw`SELECT id FROM comandos_whatsapp_equipe WHERE codigo=${r.codigo} AND "clienteTelefone"=${telefone} FOR UPDATE`;
    const atual = await tx.comandoWhatsAppEquipe.findFirst({ where: { codigo: r.codigo, clienteTelefone: telefone } });
    if (!atual || atual.estado !== "AGUARDANDO_CLIENTE" || atual.expiraEm <= new Date()) return null;
    const d = acaoEquipe.parse(atual.dados);
    if (d.tipo !== "propor_remarcacao") return null;
    const [c, conversa, acesso] = await Promise.all([
      tx.cliente.findFirst({ where: { id: d.clienteId, telefone, excluidoEm: null }, select: { id: true, aceitaMensagens: true } }),
      tx.conversa.findUnique({ where: { telefone }, select: { recusaAutomaticas: true } }),
      tx.acessoWhatsAppEquipe.findUnique({ where: { id: atual.acessoId }, select: { usuarioId: true } }),
    ]);
    if (!c?.aceitaMensagens || conversa?.recusaAutomaticas) return null;
    await tx.comandoWhatsAppEquipe.update({ where: { id: atual.id }, data: { estado: "EXECUTANDO" } });
    await auditar(tx, acesso?.usuarioId ?? null, "whatsapp_proposta_respondida", "whatsapp_comando_equipe", atual.id, { codigo: r.codigo, resposta: texto!, clienteId: c.id, origem: "CLIENTE", entradaId: wamid });
    return { atual, d };
  });
  if (!cmd) return "Essa proposta não está mais disponível. Se precisar mudar teu horário, me diz por aqui.";
  if (!r.aceitou) {
    await concluirComando(cmd.atual, "EXECUTANDO", "RECUSADO");
    return "Tudo certo! Tua proposta foi recusada e teu horário original foi mantido.";
  }
  try {
    const i = await identidadeDaAcao(cmd.atual, cmd.d);
    if (+new Date(cmd.d.inicio) <= Date.now()) throw new ErroNegocio("O horário proposto passou.");
    const novo = await alterarAgendamento(cmd.d.agendamentoId, { inicio: new Date(cmd.d.inicio), motivo: "Cliente aceitou a proposta pelo WhatsApp" }, i.sessao, {
      esperado: esperado(cmd.d), semAviso: true,
      aoSalvar: async (tx, ag) => {
        await identidadeDaAcao(cmd.atual, cmd.d, tx);
        const ok = await finalizarComando(tx, cmd.atual, "EXECUTANDO", "CONCLUIDO", { novoHorario: ag.inicio.toISOString() });
        if (!ok) throw new ErroNegocio("A confirmação não está mais disponível.");
      },
    });
    return `Tá confirmado! Teu novo horário é ${formatarHorario(novo.inicio, (await configuracao()).fuso)}.`;
  } catch (e) {
    await concluirComando(cmd.atual, "EXECUTANDO", "FALHOU", { motivo: e instanceof ErroNegocio ? e.message : "Falha ao validar ou executar a remarcação" });
    return "Não consegui concluir a troca. Avisei a equipe pra conferir teu horário.";
  }
}

export async function tratarPropostaPendente(telefone: string, texto: string | null, wamid: string, optOut: boolean) {
  const pendente = await db.comandoWhatsAppEquipe.findFirst({
    where: { clienteTelefone: telefone, estado: { in: ["EM_ENVIO", "AGUARDANDO_CLIENTE"] }, expiraEm: { gt: new Date() } },
    orderBy: { criadoEm: "desc" },
  });
  if (!pendente) return { tratou: false };
  if (optOut) {
    await concluirComando(pendente, pendente.estado, "RECUSADO", { resposta: "Opt-out", entradaId: wamid });
    return { tratou: false };
  }
  const recusa = /^(nao aceito|prefiro manter(?: o horario)?|quero manter(?: o horario)?)$/.test(normalizarComando(texto ?? ""));
  if (recusa || lerRespostaRemarcacao(texto)) {
    return { tratou: true, resposta: await respostaClienteRemarcacao(telefone, texto, wamid, recusa ? pendente.codigo : undefined) };
  }
  return { tratou: true, resposta: `Teu horário atual segue reservado. Se quiser responder sobre a troca, manda ACEITO ${pendente.codigo} ou RECUSO ${pendente.codigo}.` };
}

export async function tratarEntradaDeProposta(
  e: { whatsappAutenticado?: true; waId?: string; wamid?: string; midia?: unknown; texto: string | null },
  conversa: { telefone: string; recusaAutomaticas: boolean }, optOut: boolean, sinal: AbortSignal,
  responder: (texto: string) => Promise<unknown>,
) {
  if (!e.whatsappAutenticado || !e.wamid || !e.waId || telefoneCanonico(e.waId) !== conversa.telefone || sinal.aborted) return false;
  const texto = e.midia ? null : e.texto;
  const proposta = await tratarPropostaPendente(conversa.telefone, texto, e.wamid, optOut);
  if (!proposta.tratou && (optOut || !lerRespostaRemarcacao(texto))) return false;
  const resposta = proposta.tratou ? proposta.resposta : await respostaClienteRemarcacao(conversa.telefone, texto, e.wamid);
  if (resposta && !sinal.aborted && !conversa.recusaAutomaticas) await responder(resposta);
  return true;
}

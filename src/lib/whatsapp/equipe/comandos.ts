import { z } from "zod";
import { dataLocal, diaSemana, hhmmParaMin, instanteLocal, parseData, somarDias } from "@/lib/agenda/tempo";
import { ErroNegocio } from "@/lib/erros";
import type { PerfilWhatsApp } from "./permissoes";

export function normalizarComando(texto: string) {
  return texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim()
    .replace(/[.!?]+$/, "").replace(/^leonel[,! ]+/, "").replace(/\s+/g, " ");
}

const dia = "(hoje|ontem|amanha|domingo|segunda|terca|quarta|quinta|sexta|sabado|\\d{2}/\\d{2}(?:/\\d{4})?|\\d{4}-\\d{2}-\\d{2})(?:-feira| feira)?";
const hora = "(\\d{1,2}(?::\\d{2}|h\\d{0,2}| horas?)?)";
const dataHora = `${dia}(?:,)? (?:as )?${hora}`;
const remarcar = new RegExp(`^(?:(?:manda|mande|envia|envie) (?:uma )?mensagem (?:pro|pra|para(?: o| a)?) )?(.+?) (?:para )?remarcar(?: o horario)? (?:pra|para) ${dataHora}$`);
const remarcarComOriginal = new RegExp(`^(?:remarcar|remarca) (?:o horario (?:de|do|da) )?(.+?) de ${dataHora} (?:pra|para) ${dataHora}$`);
const remarcarDireto = new RegExp(`^(?:remarcar|remarca) (?:o horario (?:de|do|da) )?(.+?) (?:pra|para) ${dataHora}$`);
const marcar = new RegExp(`^(?:marca|marcar|agendar|agenda) (.+?) (?:para|pro|pra) (.+?) com (.+?) (?:na |no |para )?${dataHora}$`);
const bloqueio = new RegExp(`^(bloquear|bloqueia|liberar|libera) (?:minha agenda |meu horario )?(?:na |no )?${dia} das ${hora} as ${hora}$`);
const agenda = new RegExp(`^(?:a )?(?:(minha agenda|meus clientes)|(?:agenda|clientes)( de todos| da black| da barbearia)?)(?: (?:da |de |do |pra |para )?${dia})?$`);
const meses = "janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro".split(" ");
const mesNomeado = new RegExp(`(?: (?:do |no )?mes de| de) (${meses.join("|")})(?: de (20[0-9]{2}))?$`);
const faturamento = /^(?:quanto (?:(?:eu )?faturei|(?:a black |a barbearia |a gente )?faturou)|qual (?:foi )?o faturamento|(?:o )?faturamento)(?: (?:de |do |desse |deste |nesse |neste |esse |este |o )?mes)?$/;

export const competenciaEquipe = z.object({ mes: z.number().int().min(1).max(12), ano: z.number().int().min(2000).max(2099).optional() }).strict();
export type CompetenciaEquipe = z.infer<typeof competenciaEquipe>;

const introducao = /^(?:bom dia|boa tarde|boa noite|oi|ola|opa)(?: (?:leo|leonel))?[,!:.]+ +/;
const formaDePedirConsulta = /^(?:tu |voce )?(?:pode |poderia |consegue )?(?:me )?(?:mostrar|mostra|mostre|mandar|manda|mande|enviar|envia|envie|passar|passa|passe|dizer|diz|ver|consultar) +/;

export type PedidoEquipe =
  | { tipo: "confirmar"; codigo: string }
  | { tipo: "agenda_propria" | "agenda_todos"; dia?: string }
  | { tipo: "comissao_propria" | "checklist" | "estoque" }
  | { tipo: "indicadores" | "relatorios"; foco?: "faturamento"; competencia?: CompetenciaEquipe }
  | { tipo: "marcar"; servico: string; cliente: string; barbeiro: string; dia: string; hora: string }
  | { tipo: "propor_remarcacao"; cliente: string; dia: string; hora: string; diaOriginal?: string; horaOriginal?: string }
  | { tipo: "cancelar"; cliente: string; dia?: string; hora?: string }
  | { tipo: "bloquear" | "liberar"; dia: string; hora: string; fim: string };

export function interpretarComando(texto: string, perfil?: PerfilWhatsApp): PedidoEquipe | null {
  const normalizado = normalizarComando(texto);
  const confirmacao = /^confirmar #?([a-f0-9]{8})$/.exec(normalizado);
  if (confirmacao) return { tipo: "confirmar", codigo: confirmacao[1].toUpperCase() };
  const pedido = normalizado.replace(introducao, "").replace(/,? por favor$/, "");
  const t = pedido.replace(formaDePedirConsulta, "");
  const a = agenda.exec(t);
  if (a) return { tipo: a[1] || (perfil === "BARBEIRO" && !a[2]) ? "agenda_propria" : "agenda_todos", dia: a[3] };
  if (/^(?:(?:a )?minha comissao|comissao|quanto (?:vou receber|recebo|ganhei|tenho) de comissao)(?: (?:do|este|esse|neste|nesse) mes)?$/.test(t)) return { tipo: "comissao_propria" };
  if (/^(?:meu )?checklist(?: de hoje)?$/.test(t)) return { tipo: "checklist" };
  if (/^(?:o )?estoque(?: da black| da barbearia)?$/.test(t)) return { tipo: "estoque" };
  const nomeado = mesNomeado.exec(t);
  const base = (nomeado ? t.slice(0, nomeado.index) : t).replace(/ (?:da black|da barbearia|do negocio)(?= |$)/, "");
  const competencia = nomeado ? { competencia: { mes: meses.indexOf(nomeado[1]) + 1, ...(nomeado[2] && { ano: Number(nomeado[2]) }) } } : {};
  if (/^(?:os )?(?:principais )?indicadores(?: (?:do|desse|deste|nesse|neste|esse|este) mes)?$/.test(base)) return { tipo: "indicadores", ...competencia };
  if (faturamento.test(base)) return { tipo: "relatorios", foco: "faturamento", ...competencia };
  if (/^(?:o )?relatorios?(?: do mes)?$/.test(base)) return { tipo: "relatorios", ...competencia };
  const b = bloqueio.exec(pedido);
  if (b) return { tipo: b[1].startsWith("blo") ? "bloquear" : "liberar", dia: b[2], hora: b[3], fim: b[4] };
  const m = marcar.exec(pedido);
  if (m) return { tipo: "marcar", servico: m[1], cliente: m[2], barbeiro: m[3], dia: m[4], hora: m[5] };
  const detalhado = remarcarComOriginal.exec(pedido);
  if (detalhado) return { tipo: "propor_remarcacao", cliente: detalhado[1], diaOriginal: detalhado[2], horaOriginal: detalhado[3], dia: detalhado[4], hora: detalhado[5] };
  const r = remarcar.exec(pedido) ?? remarcarDireto.exec(pedido);
  if (r) return { tipo: "propor_remarcacao", cliente: r[1], dia: r[2], hora: r[3] };
  const c = new RegExp(`^(?:cancelar|cancela) (?:o horario (?:de|do|da) )?(.+?)(?: (?:na |no )?${dataHora})?$`).exec(pedido);
  if (c) return { tipo: "cancelar", cliente: c[1], dia: c[2], hora: c[3] };
  return null;
}

export function lerRespostaRemarcacao(texto: string | null) {
  const r = /^(aceito|recuso) #?([a-f0-9]{8})$/.exec(normalizarComando(texto ?? ""));
  return r ? { aceitou: r[1] === "aceito", codigo: r[2].toUpperCase() } : null;
}

export function resolverDia(valor: string | undefined, fuso: string, agora = Date.now()) {
  const hoje = dataLocal(agora, fuso);
  if (!valor || valor === "hoje") return hoje;
  if (valor === "amanha" || valor === "ontem") return somarDias(hoje, valor === "ontem" ? -1 : 1);
  const semana = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
  const d = semana.indexOf(valor);
  if (d >= 0) return somarDias(hoje, (d - diaSemana(hoje) + 7) % 7);
  const br = /^(\d{2})\/(\d{2})(?:\/(\d{4}))?$/.exec(valor);
  const iso = br ? `${br[3] ?? hoje.slice(0, 4)}-${br[2]}-${br[1]}` : valor;
  try { parseData(iso); return iso; }
  catch { throw new ErroNegocio("Informe uma data válida, como 26/11/2026."); }
}

export function horarioDoComando(dia: string, hora: string, fuso: string) {
  const h = /^(\d{1,2})(?:(?::|h)(\d{1,2})|h| horas?)?$/.exec(hora);
  if (!h || +h[1] >= 24) throw new ErroNegocio("Informe um horário válido, como 15h ou 15:30.");
  try {
    return new Date(instanteLocal(resolverDia(dia, fuso), hhmmParaMin(`${h[1]}:${(h[2] ?? "00").padStart(2, "0")}`), fuso));
  } catch {
    throw new ErroNegocio("Confira a data e a hora. Exemplo: 26/11/2026 às 15:30.");
  }
}

const iso = z.iso.datetime();
const id = z.string().min(1).max(160);
const alvo = { clienteId: id, barbeiroId: id, agendamentoId: id, original: iso, fimOriginal: iso };
export const acaoEquipe = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("marcar"), clienteId: id, barbeiroId: id, servicoId: id, inicio: iso, duracao: z.number().int().positive() }),
  z.object({ tipo: z.literal("cancelar"), ...alvo }),
  z.object({ tipo: z.literal("propor_remarcacao"), ...alvo, inicio: iso }),
  z.object({ tipo: z.literal("bloquear"), barbeiroId: id, inicio: iso, fim: iso }),
  z.object({ tipo: z.literal("liberar"), barbeiroId: id, bloqueioId: id, inicio: iso, fim: iso }),
]);
export type AcaoEquipe = z.infer<typeof acaoEquipe>;

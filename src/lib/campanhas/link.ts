/**
 * Link rastreado das campanhas (/c/r/<token>): o que a pagina mostra, o clique e o "abriu o app" depois de receber.
 * Sem login: o token (aleatorio, um por mensagem) identifica o cliente so para isso.
 */
import { configuracao } from "@/lib/agenda/carregar";
import { situacaoDoCliente } from "@/lib/assinaturas/servico";
import { db } from "@/lib/db";
import { fatiasComPesos, premiosDaDivulgacao } from "@/lib/jogos/assinatura-divulgacao";
import { noAr, paraCliente, premiosExibiveis } from "@/lib/jogos/motor";
import { multiplicador, TOTAL_BPS } from "@/lib/jogos/regras";
import { fatiasDoJogo } from "@/lib/jogos/resultado-sorteio";
import { campanhaDaRoletaDosFrios, mesmoJogoDaDivulgacao } from "@/lib/jogos/roleta-convite";
import { CAMPANHA_TESTE_FRIO, ehJornadaComRoleta, idReenvioTesteFrio, permiteRoletaTeste, PREFIXO_TESTE_FRIO } from "@/lib/convites/link";
import { envioComLinkLiberado, inicioDaValidadeDoLink } from "./link-acesso";
import { campanhaDeHidratacao, chaveHidratacao, JOGO_HIDRATACAO, premioDaHidratacao } from "@/lib/jogos/hidratacao-campanha";

const DIA = 86_400_000;
/** "Abriu o app" conta ate 14 dias depois de receber (mesma janela do "marcou depois" das campanhas). */
const JANELA_APP_DIAS = 14;

/** Dados da pagina do link, ou null se o link nao existe (ou a mensagem ainda nao saiu). */
export async function landingDaCampanha(token: string) {
  const envio = await db.campanhaEnvio.findUnique({
    where: { token, ...envioComLinkLiberado },
    include: {
      campanha: { include: { jogo: { include: { premios: { where: { ativo: true }, orderBy: [{ ordem: "asc" }, { criadoEm: "asc" }] } } } } },
      cliente: { select: { id: true, nome: true } },
      jogada: { include: { premios: { include: { agendamento: true } } } },
    },
  });
  if (!envio) return null;
  const testeFrio = permiteRoletaTeste(token, envio.campanha, envio.lote);
  if (token.startsWith(PREFIXO_TESTE_FRIO) && !testeFrio) return null;
  const cfg = await configuracao();
  const base = { nome: envio.cliente.nome.trim().split(/\s+/)[0] || "", barbearia: cfg.nomeBarbearia };
  const j = envio.campanha.jogo;
  if (!j) return { ...base, jogo: null };

  const hidratacao = j.id === JOGO_HIDRATACAO;
  if (hidratacao && (j.tipo !== "ROLETA" || !campanhaDeHidratacao(envio.campanhaId) || !premioDaHidratacao(j.premios))) return null;
  const sit = hidratacao ? null : await situacaoDoCliente(envio.cliente.id);
  const comuns = await premiosExibiveis(j.premios);
  const roletaBlack = j.tipo === "ROLETA" && (ehJornadaComRoleta(token) || campanhaDaRoletaDosFrios(envio.campanhaId));
  const usaPremiosDaDivulgacao = !hidratacao && await mesmoJogoDaDivulgacao(db, envio.campanhaId, j.id);
  const premios = usaPremiosDaDivulgacao ? await premiosDaDivulgacao(db, j.id, comuns) : comuns;
  const fatias = j.tipo !== "ROLETA" ? [] : usaPremiosDaDivulgacao
    ? fatiasComPesos(fatiasDoJogo(premios, false, 100), premios)
    : comuns.map((p) => ({ id: p.id, rotulo: p.rotulo, cor: p.cor, icone: p.icone, tipo: p.tipo, raridade: p.raridade }));
  const totalDePesos = premios.reduce((total, p) => total + p.chanceBps, 0);
  const jogada = envio.jogada ?? (hidratacao ? await db.jogada.findUnique({ where: { chave: chaveHidratacao(envio.cliente.id) },
    include: { premios: { include: { agendamento: true } } },
  }) : null);
  const vencido = +inicioDaValidadeDoLink(envio) + j.validadeDias * DIA < Date.now();
  return {
    ...base,
    jogo: {
      id: j.id, tipo: j.tipo, nome: roletaBlack ? "Roleta Black" : j.nome, roletaBlack, ...(hidratacao ? { hidratacao: true as const } : {}), raridade: j.raridade, premiosPorJogada: j.premiosPorJogada,
      ativo: noAr(j) || testeFrio,
      vencido: !jogada && vencido,
      multiplicador: multiplicador(!!sit?.valida, j.bonusAssinantePct),
      fatias,
      vitrine: premios.filter((p) => p.tipo !== "NADA").map((p) => ({ id: p.id, rotulo: p.rotulo, tipo: p.tipo, raridade: p.raridade, icone: p.icone, cor: p.cor,
        chanceBps: usaPremiosDaDivulgacao ? p.chanceBps * TOTAL_BPS / totalDePesos : p.chanceBps })),
      // Ja jogou: a pagina mostra o que saiu (abrir o link de novo nao joga outra vez).
      jogada: jogada ? paraCliente(jogada) : null,
    },
  };
}
export type Landing = NonNullable<Awaited<ReturnType<typeof landingDaCampanha>>>;

/** O provedor busca o cartão do link enquanto o envio individual ainda está reservado. */
export async function roletaComEnvioReservado(token: string) {
  const reenvioId = idReenvioTesteFrio(token);
  if (token.startsWith(PREFIXO_TESTE_FRIO) && !reenvioId) return false;
  return !!await db.campanhaEnvio.findFirst({ where: { token, lote: 0, status: "PULADO", erro: null, mensagemId: null,
    liberadoEm: { gte: new Date(Date.now() - 2 * 60_000) },
    campanha: reenvioId
      ? { id: { in: [CAMPANHA_TESTE_FRIO, reenvioId] }, status: "PAUSADA", jogo: { tipo: "ROLETA" } }
      : { jogo: { tipo: "ROLETA", ativo: true } } },
  select: { id: true } });
}

/** A pagina abriu num navegador (chamado pelo JavaScript da pagina: robo de previa de link nao conta). */
export async function registrarClique(token: string) {
  await db.campanhaEnvio.updateMany({ where: { token, ...envioComLinkLiberado, clicouEm: null }, data: { clicouEm: new Date() } });
}

/** O cliente entrou na area do cliente: conta para as campanhas que ele recebeu nos ultimos 14 dias. */
export async function marcarAppAberto(clienteId: string, agora = Date.now()) {
  await db.campanhaEnvio.updateMany({
    where: { clienteId, status: "ENVIADO", appAbertoEm: null, enviadoEm: { gte: new Date(agora - JANELA_APP_DIAS * DIA), lte: new Date(agora) } },
    data: { appAbertoEm: new Date(agora) },
  });
}

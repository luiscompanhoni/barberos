/**
 * Rotina das assinaturas (roda de hora em hora no servidor). Necessaria para
 * gateways sem recorrencia de Pix nem aviso de atraso (Pagar.me):
 * - gera o Pix do proximo mes 3 dias antes do vencimento e manda no WhatsApp;
 * - marca como vencida a cobranca que passou do dia sem pagamento;
 * - Celcash (rotina separada a cada 15 min): busca o status das assinaturas na API (a conta so tem uma URL de webhook,
 *   que pode estar em uso por outro sistema; a consulta garante que nada se perde).
 *   Continua rodando depois da troca para a Pagar.me enquanto houver assinatura antiga da Celcash.
 * - links de pagamento: confere os em aberto e expira os vencidos.
 */
import { db } from "@/lib/db";
import { configuracao } from "@/lib/agenda/carregar";
import { dataLocal, somarDias } from "@/lib/agenda/tempo";
import { gateway } from "@/lib/pagamentos/gateway";
import { PREFIXO_PIX } from "@/lib/pagamentos/pagarme";
import { notificarEmSegundoPlano } from "@/lib/whatsapp/conversas";
import { linkAbsoluto, sincronizarAssinatura, sincronizarCobranca } from "./cobrancas";
import { gerarPixDoMes } from "./cartao-pix";
import { sincronizarAntecipadosPendentes } from "@/lib/agenda/antecipado";
import { sincronizarLinksPendentes } from "@/lib/links/servico";
import { encerrarCancelados, reativarPausas } from "./retencao-rotina";
import { processarCobrancasAutomaticas } from "./cobranca-automatica-rotina";
import { recuperarWebhooksPagamento } from "@/lib/pagamentos/webhook-entrada";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { cobrancasReaisBloqueadas } from "@/lib/pagamentos/bloqueio-cobranca";
import { marcarCiclosManuaisVencidos } from "./registro-manual";
import { ehHomologacao } from "@/lib/ambiente";

const DIAS_ANTES_PIX = 3;
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export async function gerarPixDoProximoMes() {
  // A publicação pode suspender novas emissões sem interromper sincronização ou webhooks.
  if (process.env.PAGAMENTOS_EMISSAO_AUTOMATICA_PIX_ATIVA === "false" || cobrancasReaisBloqueadas("pagarme")) return 0;
  const cfg = await configuracao();
  const limite = somarDias(dataLocal(Date.now(), cfg.fuso), DIAS_ANTES_PIX);
  const assinaturas = await db.assinatura.findMany({
    where: {
      formaPagamento: "PIX",
      status: { in: ["ATIVA", "ATRASADA"] },
      gatewayId: { startsWith: PREFIXO_PIX },
      proximoVencimento: { lte: new Date(`${limite}T00:00:00Z`) },
      encerraEm: null, // cancelado no fim do ciclo: sem proxima mensalidade
    },
    include: { cliente: true, plano: true },
  });
  let geradas = 0;
  for (const a of assinaturas) {
    const venc = a.proximoVencimento!.toISOString().slice(0, 10);
    const ja = await db.cobranca.findFirst({
      where: { assinaturaId: a.id, vencimento: a.proximoVencimento!, status: { not: "CANCELADA" } },
    });
    if (ja) continue;
    try {
      const c = await gerarPixDoMes(a.id, venc);
      geradas++;
      // A emissão e a notificação têm controles separados; aviso legado não é reativado junto com atendimento.
      if (process.env.COBRANCA_LEGADA_WHATSAPP_ATIVA === "true") {
        notificarEmSegundoPlano(
          a.cliente.telefone,
          `Oi, ${a.cliente.nome.split(" ")[0]}! A mensalidade do ${a.plano.nome} (${reais(c.valorCentavos)}) vence em ${venc.split("-").reverse().join("/")}. ` +
            `Pix para pagar: ${linkAbsoluto(c.link)} 💈`,
        );
      }
    } catch (e) {
      console.error(`[rotina] falha ao gerar Pix da assinatura ${a.id}:`, e);
    }
  }
  return geradas;
}

/** Cobranca em aberto que passou do vencimento vira "vencida" (dispara o aviso). */
export async function marcarVencidas() {
  const cfg = await configuracao();
  const hoje = new Date(`${dataLocal(Date.now(), cfg.fuso)}T00:00:00Z`);
  const vencidas = await db.cobranca.findMany({
    where: { status: "PENDENTE", vencimento: { lt: hoje }, NOT: { gatewayId: { startsWith: "celtx_" } }, assinatura: { status: { not: "CANCELADA" } } },
  });
  let marcadas = 0;
  for (const c of vencidas) {
    const alterada = await sincronizarCobranca({
      id: c.gatewayId, assinaturaGatewayId: null, valorCentavos: c.valorCentavos,
      vencimento: c.vencimento.toISOString().slice(0, 10), status: "ATRASADA",
      pagaEm: null, link: null,
    }, { apenasPendente: true });
    if (alterada) marcadas++;
  }
  return marcadas;
}

/** Celcash: atualiza as cobrancas de cada assinatura feita pelo BarberOS (novas mensalidades e pagamentos). */
let celcashEmCurso: Promise<number> | null = null;

export function sincronizarCelcash(): Promise<number> {
  if (quarentenaRestauracao() || ehHomologacao()) return Promise.resolve(0);
  if (celcashEmCurso) return celcashEmCurso;
  celcashEmCurso = executarSincronizacaoCelcash().finally(() => { celcashEmCurso = null; });
  return celcashEmCurso;
}

async function executarSincronizacaoCelcash() {
  const ativas = await db.assinatura.findMany({
    where: { gatewayId: { startsWith: "celsub_" }, status: { not: "CANCELADA" } },
    select: { id: true },
  });
  let ok = 0;
  for (const a of ativas) {
    try {
      await sincronizarAssinatura(a.id);
      ok++;
    } catch (e) {
      console.error(`[rotina] falha ao consultar a Celcash (assinatura ${a.id}):`, e instanceof Error ? e.name : "falha");
    }
  }
  if (ativas.length) {
    const resumo = `[rotina-celcash] consultadas=${ativas.length} concluídas=${ok} falhas=${ativas.length - ok}`;
    if (ok !== ativas.length) console.error(resumo);
    else console.info(resumo);
  }
  return ok;
}

export async function rodarRotinaDePagamentos(opcoes: { incluirCelcash?: boolean } = {}) {
  if (quarentenaRestauracao()) return { pix: 0, vencidas: 0, celcash: 0, reativadas: 0, encerradas: 0 };
  await marcarCiclosManuaisVencidos().catch(e => console.error("[rotina] vencimento de ciclos manuais:", e instanceof Error ? e.name : "falha"));
  await recuperarWebhooksPagamento().catch(() => console.error("[rotina] recuperação de webhooks falhou"));
  // A fila de cobrança não roda sem flag e data inicial explícitas; o erro não interrompe outras rotinas.
  await processarCobrancasAutomaticas().catch((e) => console.error("[rotina] cobrança automática:", e instanceof Error ? e.message : "falha"));
  // Cancelamento com retencao: pausas que acabaram e planos no fim do ciclo.
  const reativadas = await reativarPausas().catch((e) => { console.error("[rotina] pausas:", e); return 0; });
  const encerradas = await encerrarCancelados().catch((e) => { console.error("[rotina] encerramentos:", e); return 0; });
  // Horarios pagos antes e links de pagamento (cada um no gateway do seu id).
  await sincronizarAntecipadosPendentes().catch((e) => console.error("[rotina] pagamentos antecipados:", e));
  await sincronizarLinksPendentes().catch((e) => console.error("[rotina] links de pagamento:", e));
  // Assinaturas da Celcash (feitas antes da troca de provedor) seguem sincronizadas pela Celcash.
  const celcash = opcoes.incluirCelcash === false ? 0 : await sincronizarCelcash();
  const g = await gateway();
  // Pix mensal das assinaturas Pix da Pagar.me (pixrec_), mesmo se o provedor do env mudar.
  const pix = g.pix === "avulso" || (await db.assinatura.count({ where: { gatewayId: { startsWith: PREFIXO_PIX }, status: { not: "CANCELADA" } } }))
    ? await gerarPixDoProximoMes()
    : 0;
  // Celcash consulta o provedor; nunca inferir o atraso de uma parcela celtx_ só pelo relógio local.
  const vencidas = g.nome === "pagarme" || g.nome === "celcash" ? await marcarVencidas() : 0;
  return { pix, vencidas, celcash, reativadas, encerradas };
}

/** Liga a rotina uma vez por processo (chamado do instrumentation). */
export function agendarRotina() {
  if (quarentenaRestauracao()) return;
  const g = globalThis as unknown as { rotinaPagamentos?: boolean };
  if (g.rotinaPagamentos) return;
  g.rotinaPagamentos = true;
  const rodar = () =>
    rodarRotinaDePagamentos({ incluirCelcash: false })
      .then((r) => (r.pix || r.vencidas) && console.log(`[rotina] Pix gerados: ${r.pix}, cobranças vencidas: ${r.vencidas}`))
      .catch((e) => console.error("[rotina] falhou:", e));
  setTimeout(rodar, 30_000);
  setInterval(rodar, 60 * 60_000);
  const conferirCelcash = () => {
    void sincronizarCelcash().catch(() => console.error("[rotina-celcash] sincronização não concluída"));
  };
  setTimeout(conferirCelcash, 30_000);
  setInterval(conferirCelcash, 15 * 60_000);
}

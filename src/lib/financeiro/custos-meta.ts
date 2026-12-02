import { z } from "zod";
import { ehHomologacao } from "@/lib/ambiente";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { configuracaoWhatsAppDirect } from "@/lib/whatsapp/direct";
import { credenciaisOficial } from "@/lib/whatsapp/oficial";
import type { ProvedorCusto } from "./custos-digitais-tipos";

const categoria: Record<string, string> = {
  MARKETING: "Marketing",
  MARKETING_LITE: "Marketing Lite",
  MARKETING_LITE_DYNAMIC: "Marketing Lite dinâmico",
  GROUP_MARKETING: "Marketing em grupo",
  GROUP_MARKETING_LITE: "Marketing Lite em grupo",
  UTILITY: "Utilidade",
  GROUP_UTILITY: "Utilidade em grupo",
  AUTHENTICATION: "Autenticação",
  AUTHENTICATION_INTERNATIONAL: "Autenticação internacional",
  SERVICE: "Atendimento",
  GROUP_SERVICE: "Atendimento em grupo",
  AI_BOT: "Assistente de IA",
};

const tipoGratis = new Set(["FREE_ENTRY_POINT", "FREE_CUSTOMER_SERVICE", "FREE_GROUP_CUSTOMER_SERVICE"]);
const contaSchema = z.object({ currency: z.string().regex(/^[A-Z]{3}$/) });
const pontoSchema = z.object({
  cost: z.number().finite().nonnegative(),
  volume: z.number().int().nonnegative(),
  pricing_category: z.string(),
  pricing_type: z.string(),
});
const paginaSchema = z.object({
  data: z.array(z.object({ data_points: z.array(pontoSchema) })),
  paging: z.object({ next: z.string().optional(), cursors: z.object({ after: z.string().optional() }).optional() }).optional(),
});

type Conta = { wabaId: string; tokens: string[]; provedor: string };
type Linha = ProvedorCusto["linhas"][number];
const PADRAO = "WhatsApp oficial · Meta";

function semDados(provedor: string, estado: "sem_configuracao" | "indisponivel"): ProvedorCusto {
  return { provedor, estado, moeda: null, totalMicros: null, linhas: [] };
}

async function consultar(url: URL, token: string): Promise<unknown> {
  const resposta = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    next: { revalidate: 300 },
    signal: AbortSignal.timeout(6500),
    redirect: "error",
  });
  if (!resposta.ok) throw new Error("Leitura de custos da Meta recusada");
  return resposta.json();
}

function agregar(linhas: Map<string, Linha>, ponto: z.infer<typeof pontoSchema>) {
  const nome = (categoria[ponto.pricing_category] ?? "Outras mensagens") + (tipoGratis.has(ponto.pricing_type) ? " gratuito" : "");
  const acumulado = linhas.get(nome);
  const quantidade = (acumulado?.quantidade ?? 0) + ponto.volume;
  const custoMicros = (acumulado?.custoMicros ?? 0) + Math.round(ponto.cost * 1_000_000);
  if (!Number.isSafeInteger(custoMicros) || !Number.isSafeInteger(quantidade)) throw new Error("Totais da Meta fora do intervalo suportado");
  linhas.set(nome, { nome, quantidade, custoMicros });
}

async function lerCustos(base: URL, token: string, inicio: number, fim: number) {
  const urlConta = new URL(base);
  urlConta.searchParams.set("fields", "currency");
  const urlPrecos = new URL(`${base.href}/pricing_analytics`);
  urlPrecos.search = new URLSearchParams({
    start: String(inicio), end: String(fim), granularity: "DAILY",
    dimensions: JSON.stringify(["PRICING_CATEGORY", "PRICING_TYPE"]), metric_types: JSON.stringify(["COST", "VOLUME"]),
  }).toString();

  const pontos = new Map<string, Linha>();
  const [moeda, primeiraPagina] = await Promise.all([
    consultar(urlConta, token).then(dados => contaSchema.parse(dados).currency),
    consultar(urlPrecos, token).then(dados => paginaSchema.parse(dados)),
  ]);
  let pagina = primeiraPagina;
  for (let i = 0; ; i++) {
    for (const item of pagina.data) for (const ponto of item.data_points) agregar(pontos, ponto);
    if (!pagina.paging?.next) break;
    const cursor = pagina.paging.cursors?.after;
    // Reconstroi a pagina em vez de usar uma URL externa que pode conter credenciais.
    if (!cursor || cursor === urlPrecos.searchParams.get("after") || i === 9) throw new Error("Relatório da Meta incompleto");
    urlPrecos.searchParams.set("after", cursor);
    pagina = paginaSchema.parse(await consultar(urlPrecos, token));
  }

  const linhas = [...pontos.values()].sort((a, b) => b.custoMicros - a.custoMicros || a.nome.localeCompare(b.nome, "pt-BR"));
  const totalMicros = linhas.reduce((total, linha) => total + linha.custoMicros, 0);
  if (!Number.isSafeInteger(totalMicros)) throw new Error("Total da Meta fora do intervalo suportado");
  return { moeda, linhas, totalMicros };
}

async function lerConta(conta: Conta, versao: string, inicio: number, fim: number): Promise<ProvedorCusto> {
  if (!/^v\d+\.\d+$/.test(versao) || !/^\d+$/.test(conta.wabaId) || !Number.isSafeInteger(inicio) || !Number.isSafeInteger(fim) || inicio >= fim) {
    return semDados(conta.provedor, "indisponivel");
  }
  const url = new URL(`https://graph.facebook.com/${versao}/${conta.wabaId}`);
  for (const token of conta.tokens) {
    try {
      const custos = await lerCustos(url, token, inicio, fim);
      return { provedor: conta.provedor, estado: "disponivel", ...custos };
    } catch { /* Uma credencial da mesma conta pode ter o acesso que a outra não tem. */ }
  }
  return semDados(conta.provedor, "indisponivel");
}

/** Consulta as contas oficiais, uma vez por WABA, na moeda informada pela própria Meta. */
export async function custosMeta(inicio: Date, fim: Date): Promise<ProvedorCusto[]> {
  if (ehHomologacao() || quarentenaRestauracao()) return [semDados(PADRAO, "sem_configuracao")];
  const direct = configuracaoWhatsAppDirect();
  const principal = await credenciaisOficial().catch(() => undefined);
  const contas: Conta[] = [];
  const pendentes: ProvedorCusto[] = [];

  if (direct) contas.push({ wabaId: direct.wabaId, tokens: [direct.token], provedor: PADRAO });
  if (principal?.wabaId) {
    const contaDirect = contas.find(c => c.wabaId === principal.wabaId);
    if (!contaDirect) contas.push({ wabaId: principal.wabaId, tokens: [principal.token], provedor: direct ? "WhatsApp oficial principal · Meta" : PADRAO });
    else if (!contaDirect.tokens.includes(principal.token)) contaDirect.tokens.push(principal.token);
  } else if (principal || principal === undefined) {
    pendentes.push(semDados(direct ? "WhatsApp oficial principal · Meta" : PADRAO, "indisponivel"));
  }

  if (!contas.length && !pendentes.length) return [semDados(PADRAO, "sem_configuracao")];
  const versao = process.env.WHATSAPP_API_VERSION ?? "v23.0";
  const relatorios = await Promise.all(contas.map(c => lerConta(c, versao, Math.floor(+inicio / 1000), Math.floor(+fim / 1000))));
  return [...relatorios, ...pendentes];
}

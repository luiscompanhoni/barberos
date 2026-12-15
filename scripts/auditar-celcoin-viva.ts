/**
 * Prévia de conciliação da conta Celcoin: consulta canônica e banco somente leitura.
 * Executar no ambiente autorizado de produção, com .env já configurado.
 * Não altera assinaturas, webhooks, agenda, cobranças, saldo, nem envia mensagens.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { PrismaClient } from "@prisma/client";
import { dataLocal } from "@/lib/agenda/tempo";
import { ehHomologacao } from "@/lib/ambiente";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { auditarAssinaturas, type ContratoRemoto } from "./lib/auditoria-celcoin-viva";

const db = new PrismaClient();
const BASE = "https://api-celcash.celcoin.com.br/v2";
let cache: { token: string; ate: number } | null = null;

async function tokenLeitura() {
  if (cache && cache.ate > Date.now()) return cache.token;
  const id = process.env.CELCASH_GALAX_ID, hash = process.env.CELCASH_GALAX_HASH;
  if (!id || !hash) throw new Error("Credenciais Celcoin ausentes.");
  const r = await fetch(`${BASE}/token`, {
    method: "POST", redirect: "error", cache: "no-store",
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${hash}`).toString("base64")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "authorization_code", scope: "subscriptions.read" }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = await r.json().catch(() => null) as { access_token?: string; expires_in?: number } | null;
  if (!r.ok || !j?.access_token) throw new Error("Autenticação Celcoin somente leitura falhou.");
  const duracao = Number.isFinite(j.expires_in) ? Number(j.expires_in) : 600;
  cache = { token: j.access_token, ate: Date.now() + Math.max(0, duracao - 60) * 1000 };
  return cache.token;
}

async function listarContratos() {
  const contratos = new Map<number, ContratoRemoto>();
  const limite = 100;
  let inicio = 0;
  for (let pagina = 0; pagina < 1000; pagina++) {
    const r = await fetch(`${BASE}/subscriptions?startAt=${inicio}&limit=${limite}`, {
      headers: { Authorization: `Bearer ${await tokenLeitura()}` },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(30_000),
    });
    // A API documenta 404 para nenhum contrato correspondente. Não aceitar conta vazia como prova.
    if (r.status === 404 && inicio > 0) return [...contratos.values()];
    if (!r.ok) throw new Error("Listagem Celcoin não concluída.");
    const j = await r.json().catch(() => null) as { Subscriptions?: ContratoRemoto[]; totalQtdFoundInPage?: number } | null;
    if (!Array.isArray(j?.Subscriptions) || j.Subscriptions.length > limite ||
      (j.totalQtdFoundInPage !== undefined && j.totalQtdFoundInPage !== j.Subscriptions.length)) throw new Error("Página Celcoin inconsistente.");
    if (!j.Subscriptions.length) {
      if (!inicio) throw new Error("Conta Celcoin sem contratos verificáveis.");
      return [...contratos.values()];
    }
    for (const c of j.Subscriptions) {
      if (!Number.isSafeInteger(c?.galaxPayId) || c.galaxPayId <= 0 || contratos.has(c.galaxPayId)) throw new Error("Paginação Celcoin repetida ou divergente.");
      contratos.set(c.galaxPayId, c);
    }
    inicio += j.Subscriptions.length;
  }
  throw new Error("Limite de paginação atingido: não utilizar uma base parcial.");
}

async function main() {
  const { values } = parseArgs({ options: { saida: { type: "string" } } });
  if (ehHomologacao() || quarentenaRestauracao() || process.env.CELCASH_AMBIENTE !== "producao") throw new Error("Auditoria real exige ambiente autorizado, fora da homologação e da quarentena.");
  const agora = Date.now();
  const contratos = await listarContratos();
  const local = await db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const configuracao = await tx.configuracao.findUnique({ where: { id: 1 }, select: { fuso: true, toleranciaAtrasoDias: true } });
    if (!configuracao) throw new Error("Configuração local ausente.");
    const clientes = await tx.cliente.findMany({ where: { excluidoEm: null }, select: { id: true, cpf: true, nome: true, telefone: true } });
    const assinaturas = await tx.assinatura.findMany({ select: {
      id: true, clienteId: true, gatewayId: true, status: true, precoCentavos: true,
      pausadaEm: true, encerraEm: true, ultimoPagamentoManualEm: true,
    } });
    const webhooks = await tx.webhookPagamentoEntrada.groupBy({
      by: ["estado"], where: { fonte: "celcash" }, _count: { _all: true }, _max: { criadoEm: true, atualizadoEm: true },
    });
    return { configuracao, clientes, assinaturas, webhooks };
  }, { timeout: 30_000 });
  const hoje = dataLocal(agora, local.configuracao.fuso);
  if (dataLocal(Date.now(), local.configuracao.fuso) !== hoje) throw new Error("A data de corte mudou durante a consulta; execute novamente.");
  const propostas = auditarAssinaturas(local.assinaturas, local.clientes, contratos, hoje, local.configuracao.toleranciaAtrasoDias, agora);
  const quantidades: Record<string, number> = {};
  for (const p of propostas) quantidades[`${p.tipo}:${p.estado}`] = (quantidades[`${p.tipo}:${p.estado}`] ?? 0) + 1;
  const vinculados = new Set(propostas.map(p => p.contratoId).filter(Boolean));
  const semProposta = contratos.filter(c => c.status === "active" && c.periodicity === "monthly" && !vinculados.has(`celsub_${c.galaxPayId}`));
  const resumo = {
    modo: "SOMENTE_LEITURA", dataCorte: hoje, inicioConsulta: new Date(agora).toISOString(),
    fimConsulta: new Date().toISOString(), clientesLocais: local.clientes.length,
    assinaturasLocais: local.assinaturas.length, assinaturasNaoCanceladas: propostas.length,
    contratosCelcoinConsultados: contratos.length, contratosAtivosMensaisSemProposta: semProposta.length,
    classificacao: quantidades, webhooksCelcash: local.webhooks, alteracoes: 0,
  };
  if (values.saida) writeFileSync(values.saida, JSON.stringify({ resumo, propostas, contratosSemProposta: semProposta.map(c => c.galaxPayId) }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  // IDs só constam no arquivo local restrito, não em logs; nunca exportar CPF, nome, telefone, token ou corpo de webhook.
  console.log(JSON.stringify(resumo, null, 2));
}

main().catch(() => {
  console.error("Auditoria Celcoin não concluída. Confira ambiente, credenciais, paginação e banco; não aplique uma prévia parcial.");
  process.exitCode = 1;
}).finally(() => db.$disconnect());

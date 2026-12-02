"use client";

import { useState } from "react";
import Link from "next/link";
import { CaixaTela } from "./CaixaTela";
import { ConciliacaoTela } from "./ConciliacaoTela";
import { CustosDigitaisTela } from "./CustosDigitaisTela";
import { DespesasTela } from "./DespesasTela";
import { EstornosTela } from "./EstornosTela";
import { LinksPagamentoTela } from "./LinksPagamentoTela";
import { ResultadoTela } from "./ResultadoTela";
import { ResumoTela } from "./ResumoTela";
import { HistoricoTela } from "./HistoricoTela";
import { IndicadoresTela } from "@/components/indicadores/IndicadoresTela";

export type Aba = "caixa" | "despesas" | "custos-digitais" | "links" | "estornos" | "conciliacao" | "resumo" | "resultado" | "historico" | "indicadores";
const ABAS: { k: Aba; r: string; lucro?: boolean }[] = [
  { k: "indicadores", r: "Painel do dono" },
  { k: "caixa", r: "Caixa" }, { k: "despesas", r: "Despesas" }, { k: "custos-digitais", r: "Mensagens e APIs", lucro: true }, { k: "links", r: "Links de pagamento" }, { k: "estornos", r: "Estornos" },
  { k: "conciliacao", r: "Conciliação" }, { k: "resumo", r: "Resumo do mês", lucro: true },
  { k: "resultado", r: "Resultado (Celcash e Stone)", lucro: true },
  { k: "historico", r: "Corrigir histórico" },
];

/** Financeiro: caixa, contas a pagar, links, estornos, conciliacao e (com a permissao "lucro") o resumo e o resultado do mes. */
export function FinanceiroTela({ verLucro, verIndicadores = false, gestao, dono = false, abaInicial = "caixa", estornosPendentes = 0 }: { verLucro: boolean; verIndicadores?: boolean; gestao: boolean; dono?: boolean; abaInicial?: Aba; estornosPendentes?: number }) {
  const aba = abaInicial;
  const [pendentes, setPendentes] = useState(estornosPendentes);
  const abas = ABAS.filter((a) => a.k !== "caixa" && (!a.lucro || verLucro) && (a.k !== "historico" || dono) &&
    (a.k !== "indicadores" || verIndicadores) && (a.k !== "custos-digitais" || gestao));
  return (
    <div className="space-y-4">
      <header className="crm-page-header cabecalho-gestao">
        <div><p className="eyebrow">Gestão da Black</p>
          <h1 className="titulo-marca mt-1 text-3xl">Financeiro</h1>
          <p className="mt-2 text-sm text-zinc-600">Acompanhe o resultado, organize despesas e confira os recebimentos.</p></div>
        <Link href="/caixa" className="btn">Abrir caixa do balcão →</Link>
      </header>
      <nav className="crm-subtabs black-finance-tabs print:hidden" aria-label="Áreas do financeiro da barbearia">
        {abas.map((a) => (
          <Link key={a.k} href={`/financeiro?area=empresa&aba=${a.k}`} scroll={false} aria-current={aba === a.k ? "page" : undefined}>
            {a.r}
            {a.k === "estornos" && pendentes > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-black" title="Pedidos de estorno esperando o dono">{pendentes}</span>
            )}
          </Link>
        ))}
      </nav>
      {aba === "indicadores" && verIndicadores ? <IndicadoresTela /> : aba === "caixa" ? <CaixaTela /> : aba === "despesas" ? <DespesasTela />
        : aba === "custos-digitais" && gestao && verLucro ? <CustosDigitaisTela /> : aba === "links" ? <LinksPagamentoTela />
        : aba === "estornos" ? <EstornosTela onMudou={() => fetch("/api/estornos").then((r) => r.json()).then((x) => setPendentes(x.pendentes?.filter((p: { status: string }) => p.status === "PENDENTE").length ?? 0)).catch(() => {})} />
          : aba === "historico" && dono ? <HistoricoTela /> : aba === "conciliacao" ? <ConciliacaoTela gestao={gestao} /> : aba === "resultado" ? <ResultadoTela /> : <ResumoTela />}
    </div>
  );
}

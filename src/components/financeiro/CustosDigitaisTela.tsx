"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import type { PainelCustosDigitais, ProvedorCusto } from "@/lib/financeiro/custos-digitais-tipos";
import { ROTULO_CATEGORIA } from "@/lib/financeiro/regras";
import { api, reais } from "@/lib/cliente-api";
import { mesAtual } from "./DespesasTela";

const endpoint = "/api/financeiro/custos-digitais";
const situacoes: Record<string, string> = { PENDENTE: "Em aberto", PAGA: "Paga", ANULADA_TESTE: "Anulada" };

type Consulta = { chave: string; dados: PainelCustosDigitais } | { chave: string; erro: string };

function CartaoProvedor({ dados }: { dados: ProvedorCusto }) {
  const moeda = dados.moeda;
  const custo = dados.totalMicros;
  const temValores = dados.estado === "disponivel" && moeda && custo !== null;
  return (
    <article className="cartao space-y-3">
      <h4 className="font-semibold">{dados.provedor}</h4>
      {temValores ? (
        <>
          <p className="text-2xl font-semibold tabular-nums">{formatarCusto(custo, moeda)}</p>
          {dados.linhas.length > 0 && <ul className="divide-y divide-zinc-200 text-sm">
            {dados.linhas.map((linha) => (
              <li key={linha.nome} className="flex items-start justify-between gap-3 py-2">
                <span>{linha.nome}{linha.quantidade !== null && <span className="ml-2 text-xs text-zinc-500">{linha.quantidade.toLocaleString("pt-BR")}</span>}</span>
                <span className="shrink-0 tabular-nums">{formatarCusto(linha.custoMicros, moeda)}</span>
              </li>
            ))}
          </ul>}
        </>
      ) : (
        <p className="text-sm text-zinc-500">
          {dados.estado === "sem_configuracao" ? "Acesso ao relatório de cobrança ainda pendente." : "O relatório de cobrança está indisponível."}
        </p>
      )}
    </article>
  );
}

function formatarCusto(micros: number, moeda: string) {
  return (micros / 1_000_000).toLocaleString("pt-BR", {
    style: "currency", currency: moeda, minimumFractionDigits: 2, maximumFractionDigits: 6,
  });
}

function ConsumoIa({ dados }: { dados: PainelCustosDigitais }) {
  const oficial = dados.consumoAnthropic.estado === "disponivel" ? dados.consumoAnthropic : null;
  const contagem = oficial ?? dados.consumoLocal;
  const formatar = (valor: number | null) => valor === null ? "—" : valor.toLocaleString("pt-BR");
  const desde = dados.consumoLocal && new Date(dados.consumoLocal.desde).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return (
    <section className="cartao space-y-3">
      <h3 className="font-semibold">Tokens de IA</h3>
      {contagem ? <>
        <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
          <div><dt className="text-xs text-zinc-500">Total de tokens</dt><dd className="text-lg font-semibold tabular-nums">{formatar(contagem.totalTokens)}</dd></div>
          <div><dt className="text-xs text-zinc-500">Entrada</dt><dd className="text-lg font-semibold tabular-nums">{formatar(contagem.tokensEntrada)}</dd></div>
          <div><dt className="text-xs text-zinc-500">Saída</dt><dd className="text-lg font-semibold tabular-nums">{formatar(contagem.tokensSaida)}</dd></div>
          <div><dt className="text-xs text-zinc-500">Chamadas à API</dt><dd className="text-lg font-semibold tabular-nums">{formatar(contagem.requisicoes)}</dd></div>
        </dl>
        <p className="text-xs text-zinc-500">{oficial ? "Consumo informado pela Anthropic." :
          `Chamadas registradas pelo BarberOS desde ${desde} neste mês.`}</p>
      </> : <p className="text-sm text-zinc-500">Nenhum consumo registrado pelo BarberOS neste mês.</p>}
      {!oficial && <p className="text-xs text-zinc-500">
        {dados.consumoAnthropic.estado === "sem_configuracao" ? "O histórico completo depende da conexão com o relatório da Anthropic." : "O relatório de tokens da Anthropic está indisponível."}
      </p>}
    </section>
  );
}

export function CustosDigitaisTela() {
  const id = useId();
  const [mes, setMes] = useState(mesAtual);
  const [versao, setVersao] = useState(0);
  const [consulta, setConsulta] = useState<Consulta | null>(null);
  const chave = `${mes}:${versao}`;
  const atual = consulta?.chave === chave ? consulta : null;
  const atualizar = () => setVersao((n) => n + 1);

  useEffect(() => {
    let ativo = true;
    api<PainelCustosDigitais>(`${endpoint}?mes=${encodeURIComponent(mes)}`).then(
      (dados) => { if (ativo) setConsulta({ chave, dados }); },
      (e: Error) => { if (ativo) setConsulta({ chave, erro: e.message }); },
    );
    return () => { ativo = false; };
  }, [chave, mes]);

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">Gastos de mensagens e APIs</h2>
      <div className="crm-filterbar flex flex-wrap items-end gap-2">
        <div><label className="rotulo" htmlFor={`${id}-mes`}>Mês</label>
          <input id={`${id}-mes`} type="month" className="campo" value={mes} onChange={(e) => e.target.value && setMes(e.target.value)} />
        </div>
        <button className="btn" type="button" onClick={atualizar} disabled={!atual}><RotateCcw size={15} aria-hidden="true" /> Atualizar</button>
      </div>

      <section className="space-y-2" aria-labelledby={`${id}-provedores`}>
        <h3 id={`${id}-provedores`} className="font-semibold">Custos informados pelos provedores</h3>
        {atual && "dados" in atual && (atual.dados.provedores.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2">
            {atual.dados.provedores.map((provedor) => <CartaoProvedor key={provedor.provedor} dados={provedor} />)}
          </div>
        ) : <p className="cartao text-sm text-zinc-500">Nenhum relatório de provedor disponível.</p>)}
      </section>

      {!atual && <p role="status" className="cartao text-sm text-zinc-500">Carregando os custos do mês…</p>}
      {atual && "erro" in atual && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{atual.erro}</p>}
      {atual && "dados" in atual && <ConsumoIa dados={atual.dados} />}

      <section className="cartao space-y-4" aria-labelledby={`${id}-despesas`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`${id}-despesas`} className="font-semibold">Despesas registradas no Financeiro</h3>
          <Link href="/financeiro?area=empresa&aba=despesas" className="btn">Ver despesas</Link>
        </div>

        {atual && "dados" in atual && <>
          <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
            <div><dt className="text-xs text-zinc-500">Pagas</dt><dd className="text-lg font-semibold tabular-nums">{reais(atual.dados.totalPagoCentavos)}</dd></div>
            <div><dt className="text-xs text-zinc-500">Em aberto</dt><dd className="text-lg font-semibold tabular-nums">{reais(atual.dados.totalPendenteCentavos)}</dd></div>
          </dl>
          {atual.dados.despesas.length > 0 ? <ul className="divide-y divide-zinc-200 text-sm">
            {atual.dados.despesas.map((d) => (
              <li className="flex flex-wrap items-start justify-between gap-2 py-2.5" key={d.id}>
                <div className="min-w-0"><p className="font-semibold">{d.descricao}</p>
                  <p className="text-xs text-zinc-500">{[ROTULO_CATEGORIA[d.categoria], d.fornecedor, `Vencimento ${d.vencimento.slice(0, 10).split("-").reverse().join("/")}`, situacoes[d.status]].filter(Boolean).join(" · ")}</p>
                </div>
                <span className="font-semibold tabular-nums">{reais(d.valorCentavos)}</span>
              </li>
            ))}
          </ul> : <p className="text-sm text-zinc-500">Nenhuma despesa digital registrada para este mês.</p>}
        </>}
      </section>
      <p className="text-xs text-zinc-500">Os relatórios dos provedores mostram o consumo na moeda de origem. Cada despesa registrada no Financeiro é um lançamento em reais.</p>
    </div>
  );
}

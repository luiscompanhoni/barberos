"use client";

import { useState } from "react";
import { FORMAS, type Forma, type Pagamento } from "./tipos";

export type CorrecaoPagamento = { pagamentoId: string; formaAnterior: Forma; forma: Forma; motivo: string };

export function CorrigirPagamento({ pagamento, ocupado, onSalvar }: {
  pagamento: Pagamento;
  ocupado: boolean;
  onSalvar: (dados: CorrecaoPagamento) => Promise<boolean>;
}) {
  const [edicao, setEdicao] = useState<{ formaAnterior: Forma; forma: Forma; motivo: string } | null>(null);
  if (!edicao) {
    return (
      <button type="button" className="btn mt-2 py-1 text-xs" disabled={ocupado}
        onClick={() => setEdicao({ formaAnterior: pagamento.forma, forma: pagamento.forma, motivo: "" })}>
        Corrigir forma de pagamento
      </button>
    );
  }
  return (
    <form className="mt-3 space-y-2 border-t border-zinc-200 pt-3" onSubmit={async (e) => {
      e.preventDefault();
      if (await onSalvar({ ...edicao, pagamentoId: pagamento.id })) setEdicao(null);
    }}>
      <label className="block text-xs font-semibold">
        Forma correta
        <select className="campo mt-1 w-full" autoFocus value={edicao.forma} disabled={ocupado}
          onChange={(e) => setEdicao({ ...edicao, forma: e.target.value as Forma })}>
          {FORMAS.map(({ valor, rotulo }) => <option key={valor} value={valor}>{rotulo}</option>)}
        </select>
      </label>
      <label className="block text-xs font-semibold">
        Motivo da correção
        <input className="campo mt-1 w-full" value={edicao.motivo} required minLength={2} maxLength={200} disabled={ocupado}
          onChange={(e) => setEdicao({ ...edicao, motivo: e.target.value })} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primario" disabled={ocupado || edicao.formaAnterior === edicao.forma || edicao.motivo.trim().length < 2}>
          Salvar correção
        </button>
        <button type="button" className="btn" disabled={ocupado} onClick={() => setEdicao(null)}>Voltar</button>
      </div>
    </form>
  );
}

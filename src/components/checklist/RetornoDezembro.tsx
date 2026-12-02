"use client";

import { useState } from "react";
import { ROTULOS_RETORNO, type RetornoChecklist } from "@/lib/checklist/dezembro-regras";

export function RetornoDezembro(p: {
  token: string; itemId: string; retorno: RetornoChecklist | null;
  onSalvar: (retorno: RetornoChecklist) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [situacao, setSituacao] = useState<RetornoChecklist["situacao"]>(p.retorno?.situacao ?? "AJUDA");
  const [nota, setNota] = useState(p.retorno?.nota ?? "");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    if (salvando || nota.trim().length < 3) return;
    setErro("");
    setSalvando(true);
    try {
      const r = await fetch(`/api/checklist/t/${p.token}`, { method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ itemId: p.itemId, retorno: { situacao, nota } }) });
      if (!r.ok) throw new Error("Não consegui salvar o registro. Atualize a lista e tente de novo.");
      p.onSalvar((await r.json()).retorno);
      setAberto(false);
    } catch (e) { setErro((e as Error).message); }
    finally { setSalvando(false); }
  }

  return <div className="space-y-2 px-2 py-1 text-sm">
    {p.retorno && <p role="status"><b>{ROTULOS_RETORNO[p.retorno.situacao]}</b> · {p.retorno.nota}</p>}
    {!aberto ? <button type="button" className="btn" onClick={() => setAberto(true)}>{p.retorno ? "Editar registro" : "Registrar impedimento"}</button> :
      <div className="space-y-2">
        <label className="rotulo">O que aconteceu
          <select className="campo" value={situacao} onChange={e => setSituacao(e.target.value as RetornoChecklist["situacao"])}>
            {Object.entries(ROTULOS_RETORNO).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <label className="rotulo">O que travou ou de que ajuda tu precisa
          <textarea className="campo" maxLength={280} value={nota} onChange={e => setNota(e.target.value)} />
        </label>
        <div className="flex gap-2">
          <button type="button" className="btn-primario" disabled={salvando || nota.trim().length < 3} onClick={salvar}>{salvando ? "Salvando…" : "Salvar registro"}</button>
          <button type="button" className="btn" disabled={salvando} onClick={() => { setAberto(false); setErro(""); }}>Cancelar</button>
        </div>
      </div>}
    {erro && <p role="alert" className="text-red-600">{erro}</p>}
  </div>;
}

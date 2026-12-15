"use client";

import { useEffect, useState } from "react";
import type { RestricaoCliente } from "@/lib/agenda/restricoes-cliente";
import { api, ErroApi } from "@/lib/cliente-api";

export function RestricoesCliente({ clienteId, nome }: { clienteId: string; nome: string }) {
  const url = `/api/clientes/gestao/${encodeURIComponent(clienteId)}/restricoes`;
  const [restricoes, setRestricoes] = useState<RestricaoCliente[]>([]);
  const [confirmar, setConfirmar] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState("");
  const [erro, setErro] = useState("");
  const [revisao, setRevisao] = useState(0);

  useEffect(() => {
    let ativo = true;
    api<RestricaoCliente[]>(url)
      .then(lista => { if (ativo) setRestricoes(lista); })
      .catch(e => { if (ativo) setErro(e.message); });
    return () => { ativo = false; };
  }, [url, revisao]);

  async function liberar(motivo: FormDataEntryValue | null) {
    setSalvando(true);
    setErro("");
    try {
      setRestricoes(await api<RestricaoCliente[]>(url, { method: "POST", body: { motivo } }));
      setConfirmar(false);
      setAviso("Restrição por faltas liberada. O histórico foi preservado.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao liberar acesso.");
      if (e instanceof ErroApi && e.codigo === "sem_restricao_faltas") {
        setConfirmar(false);
        setRestricoes([]);
        setRevisao(v => v + 1);
      }
    } finally {
      setSalvando(false);
    }
  }

  if (!restricoes.length && !erro && !aviso) return null;
  return <section className="cartao space-y-3">
    <h3 className="font-semibold">Agendamento pelo cliente</h3>
    {restricoes.map(r => <p key={r.tipo} className="text-sm">{r.mensagem}</p>)}
    {aviso && <p role="status">{aviso}</p>}
    {erro && <p role="alert">{erro}</p>}
    {erro && !confirmar && <button className="btn" onClick={() => { setErro(""); setRevisao(v => v + 1); }}>Consultar novamente</button>}
    {restricoes.some(r => r.tipo === "limite_faltas") && (confirmar ?
      <form className="space-y-3" onSubmit={e => {
        e.preventDefault();
        void liberar(new FormData(e.currentTarget).get("motivo"));
      }}>
        <p className="text-sm">Zerar a contagem de faltas de {nome}? O histórico permanece. Novas faltas voltam a contar e os demais limites continuam valendo.</p>
        <label className="block text-sm">Motivo (opcional)
          <textarea className="campo" name="motivo" maxLength={500} disabled={salvando} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primario" disabled={salvando}>{salvando ? "Liberando…" : "Confirmar liberação"}</button>
          <button type="button" className="btn" disabled={salvando} onClick={() => { setConfirmar(false); setErro(""); }}>Cancelar</button>
        </div>
      </form> :
      <button className="btn-primario" onClick={() => setConfirmar(true)}>Liberar acesso total</button>)}
  </section>;
}

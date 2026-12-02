"use client";

import { useEffect, useState } from "react";
import { useAcesso } from "@/components/AcessoContexto";
import { api, reais } from "@/lib/cliente-api";
import { dataLocal, hhmmParaMin, instanteLocal, minParaHhmm, minutosLocal } from "@/lib/agenda/tempo";
import { formatarTelefone } from "@/lib/telefone";
import type { AgendamentoApi, AjusteAgendaSalvo } from "./tipos";

type Cliente = AgendamentoApi["cliente"];
type Salvo = Pick<AgendamentoApi, "id" | "inicio" | "fim" | "status" | "precoCentavos" | "cadeiraId"> & { assinaturaId: string | null };

export function AjustarHorario(p: { ag: AgendamentoApi; fuso: string; podeCorrigirCaixa: boolean; onAlterado: (msg: string, salvo?: AjusteAgendaSalvo) => void }) {
  const { permissoes } = useAcesso();
  const ag = p.ag;
  const somenteCliente = ag.status === "CONCLUIDO";
  const podeTrocarCliente = !ag.caixaRegistrado || p.podeCorrigirCaixa;
  const inicioOriginal = Date.parse(ag.inicio);
  const duracaoOriginal = (Date.parse(ag.fim) - inicioOriginal) / 60_000;
  const [aberto, setAberto] = useState(false);
  const [data, setData] = useState(dataLocal(inicioOriginal, p.fuso));
  const [hora, setHora] = useState(minParaHhmm(minutosLocal(inicioOriginal, p.fuso)));
  const [duracao, setDuracao] = useState(String(duracaoOriginal));
  const [motivo, setMotivo] = useState("");
  const [cliente, setCliente] = useState<Cliente>(ag.cliente);
  const [trocando, setTrocando] = useState(false);
  const [busca, setBusca] = useState("");
  const [resultado, setResultado] = useState<{ busca: string; clientes: Cliente[]; erro?: string } | null>(null);
  const [cadeiraId, setCadeiraId] = useState(ag.cadeiraId ?? "");
  const [cadeiras, setCadeiras] = useState<{ id: string; nome: string; ativa: boolean }[]>([]);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const termo = busca.trim();
  const buscaAtual = resultado?.busca === termo ? resultado : null;
  const mudouCliente = cliente.id !== ag.cliente.id;

  useEffect(() => {
    if (aberto && !somenteCliente) api<typeof cadeiras>("/api/cadeiras").then(setCadeiras).catch(e => setErro(e.message));
  }, [aberto, somenteCliente]);
  useEffect(() => {
    if (!aberto || !trocando || termo.length < 2) return;
    let vivo = true;
    const t = setTimeout(() => {
      api<Cliente[]>(`/api/clientes?busca=${encodeURIComponent(termo)}`)
        .then(clientes => { if (vivo) setResultado({ busca: termo, clientes }); })
        .catch(e => { if (vivo) setResultado({ busca: termo, clientes: [], erro: e.message }); });
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [aberto, trocando, termo]);

  function escolher(novo: Cliente) {
    setCliente(novo);
    setTrocando(false);
    setBusca("");
    setResultado(null);
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (ocupado || trocando || (somenteCliente && !mudouCliente)) return;
    setOcupado(true);
    setErro("");
    try {
      const inicio = somenteCliente ? inicioOriginal : instanteLocal(data, hhmmParaMin(hora), p.fuso);
      const mudouHorario = !somenteCliente && (inicio !== inicioOriginal || Number(duracao) !== duracaoOriginal);
      const r = await api<Salvo>(`/api/agendamentos/${ag.id}`, {
        method: "PATCH", body: {
          ...(mudouHorario ? { inicio: new Date(inicio).toISOString(), fim: new Date(inicio + Number(duracao) * 60_000).toISOString() } : {}),
          ...(!somenteCliente && cadeiraId !== (ag.cadeiraId ?? "") ? { cadeiraId: cadeiraId || null } : {}),
          ...(mudouCliente ? { clienteId: cliente.id } : {}),
          motivo,
        },
      });
      const valor = ag.adicionais?.length ? "" : r.assinaturaId && !r.precoCentavos
        ? " Serviço incluído no plano." : ` Valor do serviço ${reais(r.precoCentavos)}.`;
      const msg = mudouCliente ? `Atendimento atualizado para ${cliente.nome}.${ag.caixaRegistrado ? " A comanda manteve os valores registrados." : valor}` : "Ajustes salvos.";
      const cadeira = cadeiras.find(c => c.id === r.cadeiraId) ?? (ag.cadeira?.id === r.cadeiraId ? ag.cadeira : null);
      const { assinaturaId, ...ajuste } = r;
      p.onAlterado(msg, {
        id: ajuste.id, status: ajuste.status, inicio: ajuste.inicio, fim: ajuste.fim, cadeiraId: ajuste.cadeiraId,
        cadeira, cliente, precoCentavos: ajuste.precoCentavos, assinante: !!assinaturaId,
        ...(!ag.adicionais?.length ? { totalServicosCentavos: ajuste.precoCentavos, coberturaPlano: assinaturaId ? "TOTAL" : "NENHUMA" } : {}),
      });
    } catch (e) {
      setErro((e as Error).message);
      setOcupado(false);
    }
  }

  if (ag.status === "CANCELADO" || (somenteCliente && (!ag.caixaRegistrado || !podeTrocarCliente))) return null;
  return <div className="mt-3">
    <button type="button" className="btn" onClick={() => setAberto(!aberto)} aria-expanded={aberto}>{somenteCliente ? "Corrigir cliente no caixa" : "Editar agendamento"}</button>
    {aberto && <form onSubmit={salvar} className="mt-3 space-y-3 rounded-lg border border-zinc-200 p-3">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="rotulo">Cliente do agendamento</p><p className="text-sm">{cliente.nome}</p></div>
          {podeTrocarCliente && <button type="button" className="btn" aria-expanded={trocando} onClick={() => trocando ? escolher(cliente) : setTrocando(true)}>
            {trocando ? "Cancelar busca" : "Trocar cliente"}
          </button>}
        </div>
        {mudouCliente && !trocando && <p className="mt-1 text-xs text-zinc-600">{ag.caixaRegistrado ? "A correção mantém a comanda e os valores registrados." : "Ao salvar, o valor será calculado para o novo cliente."} <button type="button" className="underline" onClick={() => escolher(ag.cliente)}>Desfazer troca</button></p>}
        {trocando && <div className="mt-2 space-y-1.5">
          <label className="rotulo">Buscar por nome ou telefone
            <input className="campo" type="search" maxLength={60} value={busca} onChange={e => setBusca(e.target.value)} />
          </label>
          {termo.length >= 2 && (buscaAtual?.erro ? <p role="alert" className="text-sm text-red-600">{buscaAtual.erro}</p>
            : !buscaAtual ? <p role="status" className="text-sm text-zinc-600">Buscando…</p>
            : !buscaAtual.clientes.length ? <p role="status" className="text-sm text-zinc-600">Nenhum cliente encontrado.</p>
            : <ul className="divide-y divide-zinc-200 rounded border border-zinc-200">
              {buscaAtual.clientes.map(c => <li key={c.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-zinc-50" onClick={() => escolher(c)}>
                <span className="font-medium">{c.nome}</span> · {formatarTelefone(c.telefone)}
              </button></li>)}
            </ul>)}
        </div>}
      </div>
      {!somenteCliente && <>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <label className="rotulo">Data<input required type="date" className="campo" value={data} onChange={e => setData(e.target.value)} /></label>
          <label className="rotulo">Início<input required type="time" className="campo" value={hora} onChange={e => setHora(e.target.value)} /></label>
          <label className="rotulo">Duração (min)<input required type="number" min={5} max={480} disabled={!permissoes.duracao} className="campo" value={duracao} onChange={e => setDuracao(e.target.value)} /></label>
        </div>
        <label className="rotulo">Cadeira<select className="campo" value={cadeiraId} onChange={e => setCadeiraId(e.target.value)}>
          <option value="">Não informada</option>{cadeiras.filter(c => c.ativa || c.id === cadeiraId).map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select></label>
      </>}
      <label className="rotulo">Motivo do ajuste<input maxLength={200} className="campo" value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      {erro && <p role="alert" className="text-sm text-red-600">{erro}</p>}
      <button className="btn-primario" disabled={ocupado || trocando || (somenteCliente && !mudouCliente)}>{ocupado ? "Salvando…" : somenteCliente ? "Salvar correção" : "Salvar ajustes"}</button>
    </form>}
  </div>;
}

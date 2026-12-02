"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, reais } from "@/lib/cliente-api";
import type { PainelCampeonato } from "@/lib/campeonato/painel";
import { enviarCampeonato } from "./cliente";

type PainelDono = Extract<PainelCampeonato, { tipo: "dono" }>;
type Mensagem = { texto: string; erro?: boolean };
type GrupoChecklist = { id: string; nome: string; itens: { id: string; titulo: string; horario: string | null }[] };
type AssinaturaPendente = { id: string; cliente: { nome: string }; plano: { nome: string } };

const dataLocal = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", dateStyle: "short" });
const percentual = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

function Feedback({ mensagem }: { mensagem: Mensagem | null }) {
  if (!mensagem) return null;
  return <p role={mensagem.erro ? "alert" : "status"} className={mensagem.erro ? "text-sm text-red-700" : "text-sm text-emerald-700"}>{mensagem.texto}</p>;
}

function CamposChecklist({ info }: { info: PainelDono["info"] }) {
  const router = useRouter();
  const inicio = dataLocal.format(info.inicio);
  const ultimoDia = dataLocal.format(+info.fim - 1);
  const hoje = dataLocal.format();
  const ate = hoje < ultimoDia ? hoje : ultimoDia;
  const [dia, setDia] = useState(ate);
  const [grupos, setGrupos] = useState<GrupoChecklist[] | null>(null);
  const [itemId, setItemId] = useState("");
  const [motivo, setMotivo] = useState("");
  const [mensagem, setMensagem] = useState<Mensagem | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function buscar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setOcupado(true);
    setMensagem(null);
    setGrupos(null);
    setItemId("");
    try {
      const resposta = await api<{ pessoas: GrupoChecklist[] }>("/api/checklist/itens?" + new URLSearchParams({ data: dia }));
      setGrupos(resposta.pessoas.filter(p => p.itens.length > 0));
    } catch (erro) {
      setMensagem({ texto: erro instanceof Error ? erro.message : "Não foi possível carregar as tarefas.", erro: true });
    } finally {
      setOcupado(false);
    }
  }

  async function registrar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!itemId || !motivo.trim()) return;
    setOcupado(true);
    setMensagem(null);
    try {
      const resultado = await enviarCampeonato({ op: "inaplicavel", itemId, motivo: motivo.trim() });
      if (!resultado.ok) {
        setMensagem({ texto: resultado.erro, erro: true });
        return;
      }
      setGrupos(anterior => anterior?.map(p => ({ ...p, itens: p.itens.filter(i => i.id !== itemId) })).filter(p => p.itens.length > 0) ?? null);
      setItemId("");
      setMotivo("");
      setMensagem({ texto: "Motivo registrado. A tarefa fica fora da apuração desta edição." });
      router.refresh();
    } catch {
      setMensagem({ texto: "Não foi possível registrar a tarefa. Confira a conexão.", erro: true });
    } finally {
      setOcupado(false);
    }
  }

  if (ate < inicio) return null;
  return <details className="border-t border-zinc-200 pt-3">
    <summary className="cursor-pointer text-sm font-semibold">Justificar tarefa inaplicável</summary>
    <div className="mt-3 space-y-3">
      <form onSubmit={buscar} className="flex flex-wrap items-end gap-2">
        <label className="rotulo">Dia da tarefa
          <input className="campo mt-1" type="date" required min={inicio} max={ate} value={dia} disabled={ocupado}
            onChange={e => { setDia(e.target.value); setGrupos(null); setItemId(""); }} />
        </label>
        <button type="submit" className="btn" disabled={ocupado}>Buscar tarefas</button>
      </form>
      {grupos?.length === 0 && <p className="text-sm text-zinc-600">Nenhuma tarefa nesse dia.</p>}
      {!!grupos?.length && <form onSubmit={registrar} className="space-y-2">
        <label className="rotulo block">Tarefa
          <select className="campo mt-1" value={itemId} onChange={e => setItemId(e.target.value)} required disabled={ocupado}>
            <option value="">Selecione uma tarefa…</option>
            {grupos.map(p => <optgroup key={p.id} label={p.nome}>
              {p.itens.map(i => <option key={i.id} value={i.id}>{i.horario ? i.horario + " · " : ""}{i.titulo}</option>)}
            </optgroup>)}
          </select>
        </label>
        <label className="rotulo block">Motivo
          <input className="campo mt-1" maxLength={200} value={motivo} onChange={e => setMotivo(e.target.value)} required disabled={ocupado} />
        </label>
        <button type="submit" className="btn" disabled={ocupado || !itemId || !motivo.trim()}>Registrar exclusão da tarefa</button>
      </form>}
      <Feedback mensagem={mensagem} />
    </div>
  </details>;
}

function CamposVendas({ pessoas, meuId }: Pick<PainelDono, "pessoas" | "meuId">) {
  const router = useRouter();
  const [busca, setBusca] = useState("");
  const [encontradas, setEncontradas] = useState<AssinaturaPendente[] | null>(null);
  const [assinaturaId, setAssinaturaId] = useState("");
  const [participanteId, setParticipanteId] = useState(meuId ?? "");
  const [mensagem, setMensagem] = useState<Mensagem | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function buscar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (busca.trim().length < 2) return;
    setOcupado(true);
    setMensagem(null);
    setEncontradas(null);
    setAssinaturaId("");
    try {
      const params = new URLSearchParams({ status: "PENDENTE", busca: busca.trim() });
      const resultado = await api<{ assinaturas: AssinaturaPendente[] }>("/api/assinaturas?" + params);
      setEncontradas(resultado.assinaturas);
    } catch (erro) {
      setMensagem({ texto: erro instanceof Error ? erro.message : "Não foi possível consultar as assinaturas.", erro: true });
    } finally {
      setOcupado(false);
    }
  }

  async function registrar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!assinaturaId || !participanteId) return;
    setOcupado(true);
    setMensagem(null);
    try {
      const resultado = await enviarCampeonato({ op: "venda", assinaturaId, participanteId });
      if (!resultado.ok) {
        setMensagem({ texto: resultado.erro, erro: true });
        return;
      }
      setEncontradas(anterior => anterior?.filter(a => a.id !== assinaturaId) ?? null);
      setAssinaturaId("");
      setMensagem({ texto: "Vendedor registrado. A apuração aguarda a confirmação da primeira mensalidade." });
      router.refresh();
    } catch {
      setMensagem({ texto: "Não foi possível registrar a venda. Confira a conexão.", erro: true });
    } finally {
      setOcupado(false);
    }
  }

  return <details className="border-t border-zinc-200 pt-3">
    <summary className="cursor-pointer text-sm font-semibold">Registrar venda</summary>
    <div className="mt-3 space-y-3">
      <form onSubmit={buscar} className="flex flex-wrap items-end gap-2">
        <label className="rotulo grow">Cliente
          <input className="campo mt-1" type="search" autoComplete="off" placeholder="Nome ou telefone" value={busca} minLength={2}
            maxLength={60} required onChange={e => { setBusca(e.target.value); setEncontradas(null); setAssinaturaId(""); }} disabled={ocupado} />
        </label>
        <button type="submit" className="btn" disabled={ocupado || busca.trim().length < 2}>Buscar assinatura pendente</button>
      </form>
      {encontradas?.length === 0 && <p className="text-sm text-zinc-600">Nenhuma assinatura pendente para essa busca.</p>}
      {!!encontradas?.length && <form onSubmit={registrar} className="space-y-2">
        <label className="rotulo block">Assinatura
          <select className="campo mt-1" required value={assinaturaId} onChange={e => setAssinaturaId(e.target.value)} disabled={ocupado}>
            <option value="">Selecione a assinatura…</option>
            {encontradas.map(a => <option key={a.id} value={a.id}>{a.cliente.nome} · {a.plano.nome}</option>)}
          </select>
        </label>
        <label className="rotulo block">Vendedor
          <select className="campo mt-1" required value={participanteId} onChange={e => setParticipanteId(e.target.value)} disabled={ocupado}>
            <option value="">Selecione um participante…</option>
            {pessoas.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </label>
        <button type="submit" className="btn" disabled={ocupado || !assinaturaId || !participanteId}>Confirmar vendedor</button>
      </form>}
      <Feedback mensagem={mensagem} />
    </div>
  </details>;
}

export function ApuracaoCampeonato({ painel }: { painel: PainelDono }) {
  const { checklist, vendas, pessoas, meuId, info } = painel;
  const encerrado = !!info.encerradoEm;
  return <div className="grid gap-4 xl:grid-cols-2">
    <section className="cartao space-y-3" aria-labelledby="campeonato-checklist">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold" id="campeonato-checklist">Checklist</h2>
        <Link className="btn" href="/checklist">Abrir checklist</Link>
      </div>
      <p className="text-sm text-zinc-600">A classificação usa tarefas aplicáveis concluídas no prazo e validadas. Menos devoluções desempata.</p>
      {!painel.revisorUsuarioId && <p className="text-sm text-amber-800">Defina um revisor de fora da disputa para validar as tarefas do dono.</p>}
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-zinc-200 text-xs text-zinc-600">
            <tr><th scope="col" className="py-2 pr-3">Participante</th><th scope="col" className="px-2 py-2">Validadas</th><th scope="col" className="px-2 py-2">Devoluções</th><th scope="col" className="py-2 pl-2 text-right">Taxa</th></tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {checklist.map(linha => <tr key={linha.id}>
              <th scope="row" className="py-2 pr-3 font-medium">{linha.posicao === null ? "" : linha.posicao + "º · "}{linha.nome}</th>
              <td className="px-2 py-2 tabular-nums">{linha.validadasNoPrazo}/{linha.atribuidas}</td>
              <td className="px-2 py-2 tabular-nums">{linha.devolucoes}</td>
              <td className="py-2 pl-2 text-right tabular-nums">{linha.taxa === null ? "—" : percentual.format(linha.taxa)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {!encerrado && <CamposChecklist info={info} />}
    </section>
    <section className="cartao space-y-3" aria-labelledby="campeonato-vendas">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold" id="campeonato-vendas">Vendas de planos</h2>
        <Link className="btn" href="/assinaturas">Abrir assinaturas</Link>
      </div>
      <p className="text-sm text-zinc-600">Registro piloto. Atribua a venda antes do pagamento da primeira mensalidade.</p>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-zinc-200 text-xs text-zinc-600">
            <tr><th scope="col" className="py-2 pr-3">Vendedor</th><th scope="col" className="px-2 py-2">Confirmadas</th><th scope="col" className="px-2 py-2">Em conferência</th><th scope="col" className="px-2 py-2">Inaptas</th><th scope="col" className="py-2 pl-2 text-right">Recebido</th></tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {vendas.map(linha => <tr key={linha.id}>
              <th scope="row" className="py-2 pr-3 font-medium">{linha.nome}</th>
              <td className="px-2 py-2 tabular-nums">{linha.confirmadas}</td>
              <td className="px-2 py-2 tabular-nums">{linha.aguardando}</td>
              <td className="px-2 py-2 tabular-nums">{linha.inaptas}</td>
              <td className="whitespace-nowrap py-2 pl-2 text-right tabular-nums">{reais(linha.valorConfirmadoCentavos)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {!encerrado && <CamposVendas pessoas={pessoas} meuId={meuId} />}
    </section>
  </div>;
}

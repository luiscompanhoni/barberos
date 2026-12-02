"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarCheck, Check, Clock3, Gift, Scissors, UserRound, Wallet, type LucideIcon } from "lucide-react";
import { api, reais } from "@/lib/cliente-api";
import { AVISO_PREMIO_BALCAO, premioFinanceiro, type PremioCliente } from "@/lib/jogos/tipos";
import { incluiCorte } from "@/lib/jogos/hidratacao-campanha";
import { FotoBarbeiro } from "@/components/FotoBarbeiro";
import { EtiquetasServico } from "@/components/servicos/EtiquetasServico";
import type { EtiquetaServico } from "@/lib/servicos/etiquetas";
import { SemVaga } from "./SemVaga";
import { PagarAntes } from "./PagarAntes";
import { HorarioEspecial, BotaoHorario } from "./HorarioEspecial";
import { LembreteInterrupcao } from "./LembreteInterrupcao";
import { dataLocal, minParaHhmm, minutosLocal, somarDias } from "@/lib/agenda/tempo";

const FUSO = "America/Sao_Paulo";
type Barbeiro = { id: string; nome: string; cor: string; fotoVersao: number };
type Servico = { id: string; nome: string; duracaoMin: number; precoCentavos: number; barbeiros: Barbeiro[]; etiquetas?: EtiquetaServico[] };
type Catalogo = { nomeBarbearia: string; janelaDias: number; servicos: Servico[]; pagarAntes: boolean; checkout: boolean };
type PrecoEspecial = { precoCentavos: number; peloPlano: boolean };
type Disp = { especiaisPorHorario?: Record<string, PrecoEspecial>; barbeiroId: string; nome: string; duracaoMin: number; duracoesPorHorario?: Record<string, number>; precoCentavos: number; horarios: string[] };
export type AgendaGravacao = {
  catalogo: Catalogo;
  premio: Pick<PremioCliente, "id" | "codigo" | "rotulo" | "tipo" | "expiraEm" | "hidratacaoId">;
  disponibilidade: (consulta: string) => Disp[];
};
type Opcao = { especial?: PrecoEspecial; inicio: string; barbeiroId: string; barbeiroNome: string; duracaoMin: number; precoCentavos: number };

const QUALQUER = "qualquer";
const hora = (iso: string) => minParaHhmm(minutosLocal(Date.parse(iso), FUSO));
const diaCurto = (d: string) => {
  const dt = new Date(`${d}T12:00:00Z`);
  return {
    semana: dt.toLocaleDateString("pt-BR", { weekday: "short", timeZone: "UTC" }).replace(".", ""),
    dia: dt.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" }),
  };
};

export function AgendarTela({ lembreteDisponivel = false, gravacao }: { lembreteDisponivel?: boolean; gravacao?: AgendaGravacao }) {
  const q = useSearchParams();
  const remarcarId = gravacao ? null : q.get("remarcar");
  // "Agendar para resgatar": o premio do jogo fica reservado nesse horario.
  const premioId = remarcarId ? null : gravacao?.premio.id ?? q.get("premio");
  const [tentativa, tentarPremio] = useState(0);
  const [ignorado, ignorarPremio] = useState<string | null>(null);
  const [consultaPremio, setConsultaPremio] = useState<{ id: string; tentativa: number; premio?: PremioCliente; erro?: boolean }>();
  const respostaPremio = consultaPremio?.id === premioId && consultaPremio?.tentativa === tentativa ? consultaPremio : undefined;
  const solicitado = premioId !== null && ignorado !== premioId;
  const premio = solicitado ? gravacao?.premio ?? respostaPremio?.premio : undefined;
  const aguardarPremio = solicitado && !premio;
  const [catalogo, setCatalogo] = useState<Catalogo | null>(gravacao?.catalogo ?? null);
  const [servicoId, setServicoId] = useState(gravacao ? "" : q.get("servico") ?? "");
  const [extras, setAdicionais] = useState<string[]>(remarcarId ? (q.get("adicionais")?.split(",").filter(Boolean) ?? []) : []);
  const [servicosConfirmados, setServicosConfirmados] = useState(!!remarcarId);
  const [barbeiroId, setBarbeiroId] = useState(remarcarId ? (q.get("barbeiro") ?? QUALQUER) : "");
  const [hoje] = useState(() => dataLocal(Date.now(), FUSO));
  const [data, setData] = useState(gravacao ? somarDias(hoje, 1) : hoje);
  const [respostaDisp, setRespostaDisp] = useState<{ chave: string; itens: Disp[]; erro: string } | null>(null);
  const [escolha, setEscolha] = useState<Opcao | null>(null);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [agendado, setAgendado] = useState<{ id: string; total: number; pago?: boolean; premioBalcao?: boolean } | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  const [recarregarCatalogo, setRecarregarCatalogo] = useState(0);
  const confirmando = useRef(false);
  const [previa, setPrevia] = useState<{ precoCentavos: number; peloPlano: boolean; nota: string | null; bloqueio: string | null; agendaEspecial?: boolean; totalComHidratacaoCentavos?: number } | null>(null);

  const hidratacaoId = premio?.hidratacaoId;
  const adicionais = useMemo(() => hidratacaoId && servicoId ? [hidratacaoId] : extras, [hidratacaoId, servicoId, extras]);
  const totalExibido = previa?.totalComHidratacaoCentavos ?? previa?.precoCentavos;

  useEffect(() => {
    if (!escolha || !servicoId) return;
    let vivo = true;
    const q = new URLSearchParams({ servicoId, barbeiroId: escolha.barbeiroId, inicio: escolha.inicio, ...(remarcarId ? { remarcar: remarcarId } : {}), ...(adicionais.length ? { adicionais: adicionais.join(",") } : {}), ...(hidratacaoId && premioId ? { premio: premioId } : {}) });
    const pedido = gravacao ? Promise.resolve({ precoCentavos: escolha.precoCentavos, peloPlano: false, nota: null, bloqueio: null })
      : api<NonNullable<typeof previa>>(`/api/cliente/preco?${q}`);
    pedido.then((r) => vivo && setPrevia(r)).catch(() => vivo && setErro("Não foi possível consultar o preço. Escolha o horário novamente."));
    return () => { vivo = false; setPrevia(null); };
  }, [escolha, servicoId, remarcarId, adicionais, gravacao, hidratacaoId, premioId]);

  useEffect(() => {
    if (gravacao) return;
    let ativo = true;
    api<Catalogo>("/api/cliente/servicos").then(c => { if (ativo) setCatalogo(c); }).catch((e) => { if (ativo) setErro(e.message); });
    return () => { ativo = false; };
  }, [recarregarCatalogo, gravacao]);
  useEffect(() => {
    if (gravacao || premioId === null) return;
    let ativo = true;
    api<PremioCliente[]>("/api/cliente/premios?reservar=1")
      .then(ps => { if (ativo) setConsultaPremio({ id: premioId, tentativa, premio: ps.find(p => p.id === premioId) }); })
      .catch(() => { if (ativo) setConsultaPremio({ id: premioId, tentativa, erro: true }); });
    return () => { ativo = false; };
  }, [premioId, tentativa, gravacao]);

  const servico = catalogo?.servicos.find((s) => s.id === servicoId);
  const escolhidos = [servicoId, ...adicionais].filter(Boolean);
  const servicosEscolhidos = escolhidos.map((id) => catalogo?.servicos.find((s) => s.id === id)).filter((s): s is Servico => !!s);
  const barbeirosCompativeis = servico?.barbeiros.filter((b) => servicosEscolhidos.every((s) => s.barbeiros.some((c) => c.id === b.id))) ?? [];
  const passo = !servico || !servicosConfirmados ? 1 : !barbeiroId ? 2 : !escolha ? 3 : 4;
  const podeContinuar = !!servico && barbeirosCompativeis.length > 0 && escolhidos.length <= 10 &&
    (!hidratacaoId || (incluiCorte(servico.nome) && servicosEscolhidos.some(s => s.id === hidratacaoId)));
  const flutuarContinuar = passo === 1 && podeContinuar;
  const consulta = new URLSearchParams({ data, servicoId, ...(adicionais.length ? { adicionais: adicionais.join(",") } : {}), ...(barbeiroId !== QUALQUER ? { barbeiroId } : {}), ...(remarcarId ? { remarcar: remarcarId } : {}) }).toString();
  const resultadoDisp = respostaDisp?.chave === consulta ? respostaDisp : null;
  const disp = resultadoDisp?.itens ?? null;

  useEffect(() => {
    if (!servicoId || !barbeiroId) return;
    let vivo = true;
    const pedido = gravacao ? Promise.resolve(gravacao.disponibilidade(consulta)) : api<Disp[]>(`/api/cliente/disponibilidade?${consulta}`);
    pedido
      .then((r) => vivo && setRespostaDisp({ chave: consulta, itens: r, erro: "" }))
      .catch((e) => vivo && setRespostaDisp({ chave: consulta, itens: [], erro: e.message }));
    return () => { vivo = false; };
  }, [servicoId, barbeiroId, consulta, recarregar, gravacao]);

  const opcoes = useMemo<Opcao[]>(() => {
    const mapa = new Map<string, Opcao>();
    for (const b of disp ?? []) {
      for (const h of b.horarios) {
        if (!mapa.has(h)) mapa.set(h, { inicio: h, barbeiroId: b.barbeiroId, barbeiroNome: b.nome,
          duracaoMin: b.duracoesPorHorario?.[h] ?? b.duracaoMin, precoCentavos: b.especiaisPorHorario?.[h]?.precoCentavos ?? b.precoCentavos,
          especial: b.especiaisPorHorario?.[h] });
      }
    }
    return [...mapa.values()].sort((a, b) => a.inicio.localeCompare(b.inicio));
  }, [disp]);

  async function confirmar() {
    if (!escolha || !previa || aguardarPremio || confirmando.current || (hidratacaoId && previa.totalComHidratacaoCentavos === undefined)) return;
    confirmando.current = true;
    setErro("");
    setSalvando(true);
    if (gravacao) {
      setAgendado({ id: "demonstracao", total: previa.precoCentavos, premioBalcao: premio && premioFinanceiro(premio.tipo) });
      return;
    }
    try {
      if (remarcarId) {
        const r = await api<{ premioBalcao: boolean }>(`/api/cliente/agendamentos/${remarcarId}`, { method: "PATCH", body: { inicio: escolha.inicio, barbeiroId: escolha.barbeiroId, forcarAvulso: !!previa?.bloqueio, precoEsperadoCentavos: previa?.precoCentavos, duracaoEsperadaMin: escolha.duracaoMin } });
        setAgendado({ id: remarcarId, total: previa.precoCentavos, premioBalcao: r.premioBalcao });
      } else {
        const r = await api<{ id: string }>("/api/cliente/agendamentos", { method: "POST", body: { servicoId, servicosAdicionais: adicionais, precoEsperadoCentavos: previa?.precoCentavos, duracaoEsperadaMin: escolha.duracaoMin, barbeiroId: escolha.barbeiroId, inicio: escolha.inicio, semPreferencia: barbeiroId === QUALQUER, forcarAvulso: !!previa?.bloqueio, ...(premio ? { premioId: premio.id } : {}) } });
        setAgendado({ id: r.id, total: totalExibido ?? previa.precoCentavos, premioBalcao: premio && premioFinanceiro(premio.tipo) });
      }
    } catch (e) {
      if (premio) tentarPremio(n => n + 1);
      setErro(`${(e as Error).message} Confira seus horários antes de tentar novamente.`);
      setSalvando(false);
      confirmando.current = false;
      setEscolha(null); // horario pode ter sido ocupado: mostra a lista atualizada
      setRespostaDisp(null);
      setRecarregar((n) => n + 1);
    }
  }

  if (!catalogo) return <div className="space-y-3"><p role={erro ? "alert" : "status"} className="text-sm text-zinc-500">{erro || "Carregando..."}</p>{erro && <button className="btn" onClick={() => { setErro(""); setRecarregarCatalogo(n => n + 1); }}>Tentar carregar novamente</button>}</div>;
  if (agendado && escolha) return <section className="space-y-5 entrar-suave"><CalendarCheck size={36} className="text-ouro" aria-hidden="true" /><h1 className="titulo-marca text-3xl">{remarcarId ? "Horário remarcado" : "Seu horário está agendado"}</h1><p role="status" className="text-sm">{new Date(escolha.inicio).toLocaleString("pt-BR", { dateStyle: "full", timeStyle: "short", timeZone: FUSO })} · {escolha.barbeiroNome}</p><p>{servicosEscolhidos.map(s => s.nome).join(" + ")}</p><p className="font-bold">Total: {reais(agendado.total)}</p>{agendado.premioBalcao ? <p className="cartao">{AVISO_PREMIO_BALCAO}</p> : !gravacao && agendado.total > 0 && catalogo.pagarAntes && <div className="cartao"><p className="text-sm">Quer adiantar o pagamento? Você também pode pagar na barbearia.</p><PagarAntes agendamentoId={agendado.id} precoCentavos={agendado.total} status={agendado.pago ? "PAGO" : null} checkout={catalogo.checkout} aoPagar={() => setAgendado({ ...agendado, pago: true })} /></div>}
    {gravacao ? <><p className="text-xs text-zinc-500">Agendamento simulado para a gravação.</p><button type="button" className="btn w-full" onClick={() => window.location.reload()}>Gravar de novo</button></>
      : <Link href="/c" className="btn-primario w-full">Ver meus horários</Link>}
  </section>;
  const dias = Array.from({ length: catalogo.janelaDias + 1 }, (_, i) => somarDias(hoje, i));
  const barbeiroEscolhido = barbeiroId === QUALQUER ? null : servico?.barbeiros.find((b) => b.id === barbeiroId);
  const voltarPasso = () => {
    if (confirmando.current) return;
    if (passo === 4) setEscolha(null);
    else if (passo === 3) { setBarbeiroId(""); setRespostaDisp(null); }
    else if (passo === 2 && !remarcarId) setServicosConfirmados(false);
  };

  return (
    <div aria-busy={salvando}>
      <div className="flex items-center justify-between">
        <span className="eyebrow">{remarcarId ? "Remarcar horário" : "Agendar"}</span>
        <span className="text-xs font-bold text-zinc-500 uppercase">Passo {passo} de 4</span>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {[1, 2, 3, 4].map((n) => <div key={n} className={`h-1 rounded-full transition ${n <= passo ? "bg-ouro" : "bg-zinc-200"}`} />)}
      </div>
      {erro && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-700">{erro}</p>}
      {aguardarPremio && <div className="cartao space-y-2">
        <p role="status">{!respostaPremio ? "Consultando seu prêmio…" : respostaPremio.erro ? "Não foi possível consultar seu prêmio." : "Este prêmio não está disponível para este agendamento."}</p>
        {respostaPremio && <button type="button" className="btn" onClick={() => tentarPremio(n => n + 1)}>Consultar novamente</button>}
        <button type="button" className="btn" onClick={() => ignorarPremio(premioId)}>Agendar sem o prêmio</button>
      </div>}
      {premio && (
        <div className="mt-5 flex items-center gap-3 rounded-xl border border-ouro/50 bg-ouro/10 p-3 text-sm">
          <Gift className="shrink-0 text-ouro" size={20} />
          <span className="min-w-0 flex-1">Usando o prêmio <b>{premio.rotulo}</b> <span className="font-mono text-xs text-zinc-500">{premio.codigo}</span>
            {premio.expiraEm && <span className="block text-xs text-zinc-500">Escolha um horário até {new Date(premio.expiraEm).toLocaleDateString("pt-BR", { timeZone: FUSO })}.</span>}
          </span>
          <button type="button" disabled={salvando} className="text-xs font-semibold text-zinc-500 underline" onClick={() => ignorarPremio(premioId)}>Não usar</button>
        </div>
      )}

      {passo === 1 && (
        <Passo eyebrow="Comece por aqui" titulo="Quais serviços?">
          <p className="mb-4 text-sm text-zinc-500">{hidratacaoId ? "Escolha o corte. A hidratação será incluída de presente no mesmo horário." : "Escolha um ou mais serviços para o mesmo atendimento."}</p>
          <div className="space-y-3">
            {catalogo.servicos.filter(s => !hidratacaoId || incluiCorte(s.nome)).map((s) => (
              <button key={s.id} type="button" aria-pressed={escolhidos.includes(s.id)} className="cartao-clicavel black-agendar-servico flex w-full items-center gap-4 p-5 text-left" onClick={() => {
                if (hidratacaoId) { setServicoId(servicoId === s.id ? "" : s.id); return; }
                const ids = escolhidos.includes(s.id) ? escolhidos.filter((id) => id !== s.id) : [...escolhidos, s.id];
                setServicoId(ids[0] ?? ""); setAdicionais(ids.slice(1));
              }}>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{s.nome}</span>
                  <span className="mt-1 block text-xs text-zinc-500">{s.duracaoMin} min · {reais(s.precoCentavos)}</span>
                  <EtiquetasServico etiquetas={s.etiquetas} />
                </span>
                <Check size={20} className={`shrink-0 text-ouro ${escolhidos.includes(s.id) ? "" : "invisible"}`} aria-hidden="true" />
              </button>
            ))}
          </div>
          <p role="status" aria-live="polite" aria-atomic="true" className={servicosEscolhidos.length > 0 ? "mt-4 text-sm" : "sr-only"}>
            {servicosEscolhidos.length > 0 ? <>{servicosEscolhidos.length} selecionado(s) · {servicosEscolhidos.reduce((t, s) => t + s.duracaoMin, 0)} min · valor de tabela {reais(servicosEscolhidos.reduce((t, s) => t + (s.id === hidratacaoId ? 0 : s.precoCentavos), 0))}. O valor final pode variar conforme o profissional e o plano.</> : "Nenhum serviço selecionado."}
          </p>
        </Passo>
      )}

      {passo === 2 && servico && (
        <Passo eyebrow="Escolha o profissional" titulo="Com quem?">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <button className="cartao-clicavel px-4 py-6 text-center" onClick={() => setBarbeiroId(QUALQUER)}>
              <div className="mx-auto grid h-24 w-24 place-items-center rounded-full border-2 border-zinc-300 bg-zinc-200"><UserRound size={34} className="text-ouro" /></div>
              <p className="mt-4 text-sm font-bold">Qualquer barbeiro</p>
              <p className="mt-1 text-[11px] text-zinc-500">Mais horários</p>
            </button>
            {barbeirosCompativeis.map((b) => (
              <button key={b.id} className="cartao-clicavel px-4 py-6 text-center" onClick={() => setBarbeiroId(b.id)}>
                <FotoBarbeiro id={b.id} nome={b.nome} cor={b.cor} versao={b.fotoVersao} tamanho={96} className="mx-auto" />
                <p className="mt-4 text-sm font-bold">{b.nome}</p>
              </button>
            ))}
          </div>
        </Passo>
      )}

      {passo === 3 && servico && (
        <Passo eyebrow={`${servicosEscolhidos.map((s) => s.nome).join(" + ")} · ${barbeiroEscolhido?.nome ?? "qualquer barbeiro"}`} titulo="Quando?">
          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-3 [scrollbar-width:none]">
            {dias.map((d) => {
              const c = diaCurto(d);
              const sel = d === data;
              return (
                <button key={d} aria-pressed={sel} onClick={() => { if (!sel) { setData(d); setRespostaDisp(null); } }}
                  className={`min-w-[68px] shrink-0 rounded-xl border p-3 text-center text-xs font-bold transition ${sel ? "border-ouro bg-ouro text-fundo" : "border-zinc-200 bg-white text-zinc-500 hover:border-zinc-400"}`}>
                  <span className="block capitalize">{c.semana}</span>
                  <span className={`mt-0.5 block text-sm ${sel ? "" : "text-zinc-900"}`}>{c.dia}</span>
                </button>
              );
            })}
          </div>
          <p className="rotulo mt-6">Horários disponíveis</p>
          {resultadoDisp?.erro ? <div className="mt-3 space-y-3"><p role="alert" className="text-sm text-red-700">{resultadoDisp.erro}</p><button className="btn" onClick={() => { setRespostaDisp(null); setRecarregar(n => n + 1); }}>Tentar buscar horários novamente</button></div> : !disp ? (
            <p role="status" className="mt-3 text-sm text-zinc-500">Buscando horários…</p>
          ) : opcoes.length === 0 ? (
            gravacao ? <p role="status" className="mt-3 text-sm">Escolha outro dia da demonstração.</p>
              : <SemVaga key={`${data}|${barbeiroId}|${escolhidos.join(",")}`} data={data} servicoId={servico.id} servicosAdicionais={adicionais} barbeiroId={barbeiroId === QUALQUER ? null : barbeiroId}
                aoAtualizar={() => { setRespostaDisp(null); setRecarregar(n => n + 1); }} />
          ) : (
            <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
              {opcoes.map((o) => (
                <BotaoHorario key={o.inicio} hora={hora(o.inicio)} especial={o.especial}
                  onClick={() => { setErro(""); setEscolha(o); }} />
              ))}
            </div>
          )}
        </Passo>
      )}

      {passo === 4 && escolha && servico && (
        <Passo eyebrow="Confirme seu horário" titulo="Tudo certo?">
          <div className="cartao-destaque grid gap-5 p-6">
            {(previa?.agendaEspecial || escolha.especial) && <div className="w-fit rounded-full bg-red-50 px-3 py-1"><HorarioEspecial /></div>}
            <Linha Icone={Scissors} rotulo="Serviços" valor={servicosEscolhidos.map((s) => s.nome).join(" + ")} />
            <Linha Icone={UserRound} rotulo="Barbeiro" valor={escolha.barbeiroNome} />
            <Linha Icone={CalendarCheck} rotulo="Data"
              valor={new Date(escolha.inicio).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: FUSO })} />
            <Linha Icone={Clock3} rotulo="Horário" valor={hora(escolha.inicio)} />
            <Linha Icone={Clock3} rotulo="Duração total" valor={`${escolha.duracaoMin} min`} />
            <Linha Icone={Wallet} rotulo="Valor"
              valor={!previa ? hidratacaoId ? "Conferindo…" : reais(escolha.precoCentavos) : previa.peloPlano && totalExibido === 0 ? "Incluso no seu plano" : `${reais(totalExibido ?? previa.precoCentavos)}${previa.nota ? ` (${previa.nota})` : ""}`}
              destaque={!!previa?.peloPlano} />
          </div>
          {!previa && <p role="status" className="mt-3 text-sm text-zinc-500">Conferindo o valor final…</p>}
          {previa?.bloqueio && (
            <div className="mt-4 rounded-xl border border-ouro/30 bg-ouro/5 p-4 text-xs leading-5 text-zinc-600">
              <strong className="text-ouro">Regra do plano:</strong> {previa.bloqueio}
            </div>
          )}
        </Passo>
      )}

      <div className={`mt-8 flex gap-3 ${flutuarContinuar ? "min-h-12" : ""}`}>
        {passo > 1 && !(passo === 2 && remarcarId) && (
          <button className="btn h-12 w-12 shrink-0 p-0" aria-label="Voltar" disabled={salvando} onClick={voltarPasso}><ArrowLeft size={18} /></button>
        )}
        {passo === 1 && (
          <button type="button" disabled={!podeContinuar} onClick={() => setServicosConfirmados(true)}
            className={`btn-primario h-12 ${flutuarContinuar
              ? `fixed right-[max(1rem,env(safe-area-inset-right))] z-40 gap-2 px-5 shadow-xl ${gravacao ? "bottom-[max(1rem,env(safe-area-inset-bottom))]" : "bottom-[calc(5rem+env(safe-area-inset-bottom))]"}`
              : "flex-1"}`}>
            Continuar {flutuarContinuar && <ArrowRight size={18} aria-hidden="true" />}
          </button>
        )}
        {passo === 4 && (
          <button className="btn-primario h-12 flex-1" onClick={confirmar} disabled={salvando || !previa || aguardarPremio || (!!hidratacaoId && previa.totalComHidratacaoCentavos === undefined)}>
            {salvando ? "Confirmando..." : (previa?.bloqueio || previa?.agendaEspecial) ? `Confirmar total · ${reais(totalExibido ?? previa.precoCentavos)}` : remarcarId ? "Confirmar remarcação" : "Confirmar agendamento"}
          </button>
        )}
      </div>
      {!gravacao && lembreteDisponivel && !remarcarId && servicoId && <LembreteInterrupcao chaveAtividade={`${passo}|${escolhidos.join(",")}|${barbeiroId}|${data}|${escolha?.inicio ?? ""}`} />}
      {passo === 1 && escolhidos.length > 0 && !barbeirosCompativeis.length && <p className="mt-3 text-sm text-red-700">Nenhum profissional realiza todos esses serviços. Ajuste a seleção.</p>}
      {passo === 1 && escolhidos.length > 10 && <p className="mt-3 text-sm text-red-700">Selecione até 10 serviços.</p>}
      {!gravacao && passo < 4 && <Link href="/c" className="mt-6 block text-center text-sm text-zinc-500 hover:text-zinc-900">Voltar para meus horários</Link>}
    </div>
  );
}

function Passo({ eyebrow, titulo, children }: { eyebrow: string; titulo: string; children: React.ReactNode }) {
  const cabecalho = useRef<HTMLHeadingElement>(null);
  useEffect(() => { cabecalho.current?.focus(); }, [titulo]);
  return (
    <section className="entrar-suave">
      <p className="eyebrow mt-8">{eyebrow}</p>
      <h1 ref={cabecalho} tabIndex={-1} className="titulo-marca mt-3 mb-7 text-4xl">{titulo}</h1>
      {children}
    </section>
  );
}

function Linha({ Icone, rotulo, valor, destaque }: { Icone: LucideIcon; rotulo: string; valor: string; destaque?: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <Icone className="shrink-0 text-ouro" size={20} />
      <div>
        <p className="text-[10px] font-bold text-zinc-500 uppercase">{rotulo}</p>
        <p className={`mt-1 text-sm font-bold first-letter:uppercase ${destaque ? "text-ouro" : ""}`}>{valor}</p>
      </div>
    </div>
  );
}

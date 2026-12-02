"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Marca } from "@/components/Marca";
import { AgendarTela } from "@/components/cliente/AgendarTela";
import { montarAgendaGravacao } from "@/components/cliente/agenda-gravacao";
import { api } from "@/lib/cliente-api";
import type { vitrineDivulgacao } from "@/lib/jogos/divulgacao";
import { premioParaAgendar, type JogadaCliente } from "@/lib/jogos/tipos";
import { RoletaBlack } from "./RoletaBlack";

type Vitrine = NonNullable<Awaited<ReturnType<typeof vitrineDivulgacao>>>;
const CODIGO_GRAVACAO = "123456";

export function RoletaDivulgacao({ caminho, jogo, conectado, whatsapp, previaGravacao }: {
  caminho: string; jogo: Vitrine; conectado: boolean; whatsapp: string | null;
  previaGravacao: JogadaCliente | null;
}) {
  const rota = `/api/auth/roleta/${caminho}`;
  const [previa, setPrevia] = useState(jogo.previa);
  const [jogada, setJogada] = useState(jogo.pendente);
  const [bonus, setBonus] = useState(jogo.bonus);
  const [mostrarBonus, setMostrarBonus] = useState(false);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [etapaGravacao, setEtapaGravacao] = useState<"roleta" | "confirmado" | "agenda">("roleta");
  const [permiteAjuda, setPermiteAjuda] = useState(false);
  const [enviouCodigo, setEnviouCodigo] = useState(false);
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [codigo, setCodigo] = useState("");
  const [aceiteTermos, setAceiteTermos] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");

  useEffect(() => {
    if (jogo.somenteIndividual || previaGravacao) return;
    api(rota, { method: "POST", body: { acao: "visita" } }).catch(() => {});
  }, [jogo.somenteIndividual, previaGravacao, rota]);

  async function acaoDeRetirada(executar: () => Promise<void>) {
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    try {
      await executar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Tente novamente.");
    } finally {
      setOcupado(false);
    }
  }

  function retirar() {
    if (previaGravacao || !conectado) {
      setMostrarFormulario(true);
      return;
    }
    void acaoDeRetirada(async () => {
      setJogada(await api<JogadaCliente>(rota, { method: "POST", body: { acao: "retirar", permiteAjuda } }));
    });
  }

  function confirmar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (previaGravacao) {
      if (!enviouCodigo) {
        setEnviouCodigo(true);
      } else if (codigo !== CODIGO_GRAVACAO) {
        setErro(`Use o código de gravação ${CODIGO_GRAVACAO}.`);
        return;
      } else {
        setEtapaGravacao("confirmado");
      }
      setErro("");
      return;
    }
    void acaoDeRetirada(async () => {
      if (enviouCodigo) {
        setJogada(await api<JogadaCliente>(rota, { method: "POST", body: { acao: "confirmar", nome, telefone, codigo, aceiteTermos, permiteAjuda } }));
      } else {
        const r = await api<{ codigoTeste?: string }>(rota, { method: "POST", body: { acao: "codigo", telefone } });
        setCodigo(r.codigoTeste ?? "");
        setEnviouCodigo(true);
      }
    });
  }

  const resultado = previa?.resultado;
  const fatia = resultado?.tipo === "ROLETA" ? resultado.fatias[resultado.indice] : null;
  const premioDoGiro = fatia?.rotulo;
  const ganhos = [jogada, bonus].flatMap(giro => giro ? giro.premios : []);
  const premiosAgendaveis = ganhos.filter(premio => premioParaAgendar([premio]));
  const agenda = "/c/agendar?roleta=divulgacao";
  const ajuda = <label className="flex items-start gap-2 text-sm">
    <input type="checkbox" checked={permiteAjuda} onChange={e => setPermiteAjuda(e.target.checked)} />
    Aceito receber mensagens da Black no WhatsApp, incluindo ajuda do Leonel pra marcar e usar meu prêmio.
  </label>;

  if (etapaGravacao === "agenda" && fatia) return <main className="mx-auto w-full max-w-md px-4 py-8">
    <AgendarTela gravacao={montarAgendaGravacao(fatia)} />
  </main>;

  return <main className="mx-auto w-full max-w-md space-y-5 px-4 py-8">
    <div className="flex justify-center"><Marca nome="Black Barber" /></div>
    <header className="space-y-2 text-center">
      <h1 className="titulo-marca text-3xl">{jogo.nome}</h1>
      {jogo.somenteIndividual
        ? <p>Teu giro individual na Roleta Black. Use o prêmio junto de um corte ou outro atendimento na Black.</p>
        : <p>Dois giros de presente. Confirme o primeiro prêmio pra liberar o giro extra. Use teus prêmios junto de um corte ou outro atendimento na Black.</p>}
    </header>

    <RoletaBlack jogo={{ ...jogo, pendente: null }} campanha largurasIguais
      antesDeGirar={() => !premioDoGiro || Boolean(jogada)}
      jogar={() => previaGravacao ? Promise.resolve(previaGravacao) : api<JogadaCliente>(rota, { method: "POST", body: jogo.somenteIndividual ? { acao: "girar_individual" }
        : { acao: "girar", ...(jogada && { extra: true }) } })}
      aoRevelar={resultado => {
        if (jogada || jogo.somenteIndividual) {
          setBonus(resultado);
          setMostrarBonus(true);
        } else if (resultado.premios.length) setJogada(resultado);
        else setPrevia(resultado);
      }} />
    <p className="text-center text-sm">As chances variam por prêmio.{jogo.fatias.some(f => f.rarissimo) && " A assinatura do Plano de Corte é raríssima."}</p>

    {premioDoGiro && !jogada && etapaGravacao === "roleta" && <div className="jogo-modal-fundo" role="dialog" aria-modal="true" aria-labelledby="premio-divulgacao-titulo">
      <div className="jogo-modal jogo-surgir">
        <h2 id="premio-divulgacao-titulo" className="jogo-titulo text-center text-3xl">Você ganhou!</h2>
        <p className="mt-3 text-center font-bold">{premioDoGiro}</p>
        {mostrarFormulario ? <form className="mt-5 space-y-3" onSubmit={confirmar}>
          {!enviouCodigo ? <>
            <label className="grid gap-1">Nome
              <input className="campo" autoComplete={previaGravacao ? "off" : "name"} required minLength={2} maxLength={60} value={nome} onChange={e => setNome(e.target.value)} />
            </label>
            <label className="grid gap-1">WhatsApp com DDD
              <input className="campo" type="tel" autoComplete={previaGravacao ? "off" : "tel"} required value={telefone} onChange={e => setTelefone(e.target.value)} />
            </label>
            <button className="btn-primario w-full" disabled={ocupado}>Enviar código pelo WhatsApp</button>
          </> : <>
            <label className="grid gap-1">Código recebido no WhatsApp
              <input className="campo" autoComplete={previaGravacao ? "off" : "one-time-code"} inputMode="numeric" pattern="[0-9]{6}" required value={codigo} onChange={e => setCodigo(e.target.value)} />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" required checked={aceiteTermos} onChange={e => setAceiteTermos(e.target.checked)} />
              <span>Aceito os <Link className="underline" href="/termos" target="_blank">Termos de Uso</Link> e a <Link className="underline" href="/privacidade" target="_blank">Política de Privacidade</Link>.</span>
            </label>
            {ajuda}
            <button className="btn-primario w-full" disabled={ocupado}>Confirmar e retirar meu prêmio</button>
            <button type="button" className="text-sm underline" disabled={ocupado}
              onClick={() => { setEnviouCodigo(false); setErro(""); }}>Alterar número ou pedir outro código</button>
          </>}
        </form> : <div className="mt-5 grid gap-3">
          {conectado && !jogo.identificou && ajuda}
          <button type="button" className="jogo-botao-ouro" disabled={ocupado} onClick={retirar}>Retirar meu prêmio</button>
        </div>}
        {erro && <p role="alert" className="mt-3 text-sm text-red-700">{erro}</p>}
      </div>
    </div>}

    {mostrarBonus && bonus && <div className="jogo-modal-fundo" role="dialog" aria-modal="true" aria-labelledby="premio-extra-titulo">
      <div className="jogo-modal jogo-surgir text-center">
        <h2 id="premio-extra-titulo" className="jogo-titulo text-3xl">Você ganhou!</h2>
        <p className="mt-3 font-bold">{bonus.premios[0]?.rotulo}</p>
        <button type="button" className="jogo-botao-ouro mt-5" onClick={() => setMostrarBonus(false)}>{jogo.somenteIndividual ? "Ver meu prêmio" : "Ver meus prêmios"}</button>
      </div>
    </div>}
    {jogo.somenteIndividual && bonus && <div className="text-center">
      {bonus.premios.map(premio => <p key={premio.id}><strong>{premio.rotulo}</strong> · Código {premio.codigo}</p>)}
    </div>}
    {etapaGravacao === "confirmado" && <button type="button" className="btn-primario w-full"
      onClick={() => { setEtapaGravacao("agenda"); window.scrollTo(0, 0); }}>Agendar meu atendimento</button>}
    {jogada && <div className="grid gap-2">
      {premiosAgendaveis.map(premio => <Link key={premio.id} prefetch={false} href={`${agenda}&premio=${encodeURIComponent(premio.id)}`} className="btn-primario w-full">
        {ganhos.length > 1 ? `Agendar com ${premio.rotulo}` : "Agendar meu atendimento"}
      </Link>)}
      {(!premiosAgendaveis.length || ganhos.some(premio => premio.tipo === "CREDITO")) && <Link prefetch={false} href={agenda} className="btn-primario w-full">
        Agendar meu atendimento
      </Link>}
    </div>}
    {whatsapp && <a href={`${whatsapp}?text=${encodeURIComponent("Oi, Leonel! Preciso de ajuda com a roleta da Black.")}`}
      className="block text-center text-sm underline" target="_blank" rel="noreferrer">Pedir ajuda ao Leonel</a>}
  </main>;
}

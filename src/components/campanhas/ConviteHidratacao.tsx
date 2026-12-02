"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { RodaBlack, type RodaRef } from "@/components/jogos/roleta/RodaBlack";
import { useMovimentoReduzido } from "@/components/jogos/kit/useMovimentoReduzido";
import { VisitaConvite } from "@/components/convites/VisitaConvite";
import { premioParaAgendar, type FatiaRoleta, type JogadaCliente } from "@/lib/jogos/tipos";

const cores = ["#141517", "#f0bb59", "#222429", "#e6ab4a", "#141517", "#f0bb59"];
const fatias = cores.map((cor, i): FatiaRoleta => ({
  id: `hidratacao-${i}`, rotulo: "Hidratação", cor, icone: "pomada", tipo: "SERVICO", raridade: "COMUM",
}));

export function ConviteHidratacao({ token, ativa, inicial, registrar }: {
  token: string; ativa: boolean; inicial: JogadaCliente | null; registrar: () => Promise<JogadaCliente>;
}) {
  const router = useRouter();
  const reduzido = useMovimentoReduzido();
  const roda = useRef<RodaRef>(null);
  const entradaEmCurso = useRef(false);
  const animacaoEmCurso = useRef(false);
  const [girando, setGirando] = useState(false);
  const [entrando, setEntrando] = useState(false);
  const [erro, setErro] = useState("");
  const horario = inicial?.premios.some(p => p.status === "RESERVADO" && p.agendamento);

  async function animar() {
    if (animacaoEmCurso.current) return;
    animacaoEmCurso.current = true;
    setGirando(true);
    try { await roda.current?.girarAte(0, { reduzido }); }
    finally { animacaoEmCurso.current = false; setGirando(false); }
  }

  async function agendar() {
    if (entradaEmCurso.current) return;
    entradaEmCurso.current = true;
    setEntrando(true);
    setErro("");
    try {
      const premio = premioParaAgendar((inicial ?? await registrar()).premios);
      if (!premio) throw new Error("Confira o benefício nos seus horários ou fale com a Black.");
      const parametros = new URLSearchParams({ convite: token, voltar: `/c/agendar?premio=${encodeURIComponent(premio.id)}` });
      router.push(`/c/entrar?${parametros}`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível abrir o agendamento.");
      setEntrando(false);
      entradaEmCurso.current = false;
    }
  }

  return <div className="space-y-5 text-center">
    <VisitaConvite etapa="clique" token={token} />
    <header className="space-y-2">
      <h1 className="titulo-marca text-3xl">Hidratação de presente</h1>
      <p>Agende um corte pelo app da Black e a hidratação fica por nossa conta.</p>
    </header>
    {ativa && <div className="jogo-palco jogo-fumaca p-5">
      <RodaBlack ref={roda} fatias={fatias} girando={girando} podeGirar={!girando} aoGirar={animar}
        rotuloBotao="ANIMAR" rotuloAcessivel="Ver a animação da hidratação garantida" />
    </div>}
    {erro && <p role="alert" className="text-sm">{erro}</p>}
    {horario ? <Link className="btn-primario w-full py-3.5" href="/c">Ver meu horário</Link>
      : ativa ? <button type="button" className="btn-primario w-full py-3.5" disabled={entrando} onClick={agendar}>
        {entrando ? "Abrindo agenda…" : "Agendar corte com hidratação"}
      </button>
      : <p role="status" className="cartao">Este convite já encerrou.</p>}
  </div>;
}

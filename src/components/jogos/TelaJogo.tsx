"use client";

/**
 * Tela de um jogo da area do cliente: carrega a central (jogadas, vitrine, pendente) e mostra o jogo certo.
 * "caixas" junta os niveis de caixa (Black, Gold, Legend) numa tela so.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { api } from "@/lib/cliente-api";
import { RESUMO_ESTREIA, type CentralJogos } from "@/lib/jogos/tipos";
import { CaixasBlack } from "./caixas/CaixasBlack";
import { RaspadinhaBlack } from "./raspadinha/RaspadinhaBlack";
import { RoletaBlack } from "./roleta/RoletaBlack";

export function TelaJogo({ id }: { id: string }) {
  const [c, setC] = useState<CentralJogos | null>(null);
  const [erro, setErro] = useState("");
  const carregar = useCallback(() => api<CentralJogos>("/api/cliente/jogos").then(setC).catch(e => {
    setErro(e instanceof Error ? e.message : "Não foi possível atualizar suas jogadas.");
  }), []);
  useEffect(() => { void carregar(); }, [carregar]);
  const atualizar = (confirmacao?: Promise<unknown>) => {
    setC(null);
    setErro("");
    // Fechar a animação pode acontecer antes da confirmação do consumo ou da revelação.
    void Promise.resolve(confirmacao).then(carregar, carregar);
  };

  const voltar = <Link href="/c/jogos" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-zinc-500"><ChevronLeft size={16} /> Jogos</Link>;
  const avisoEstreia = <p className="mb-4 text-sm text-zinc-600">{RESUMO_ESTREIA}</p>;
  if (!c) return <div>{voltar}<div className="py-16 text-center text-sm text-zinc-500"><p role="status">{erro || "Carregando..."}</p>
    {erro && <button type="button" className="jogo-botao-texto mx-auto mt-3" onClick={() => atualizar()}>Tentar de novo</button>}</div></div>;

  const estreia = c.jogos.some(j => j.estreia);
  if (id === "caixas") {
    const caixas = c.jogos.filter(j => j.tipo === "CAIXA" && (!estreia || j.estreia));
    return <div>{voltar}{caixas.some(j => j.estreia) && avisoEstreia}{caixas.length ? <CaixasBlack jogos={caixas} aoAtualizar={atualizar} /> : <ForaDoAr />}</div>;
  }
  const jogo = c.jogos.find((j) => j.id === id);
  if (!jogo) return <div>{voltar}<ForaDoAr /></div>;
  if (estreia && !jogo.estreia) return <div>{voltar}{avisoEstreia}<p className="text-sm text-zinc-500">Esse jogo fica disponível depois da estreia.</p></div>;
  return (
    <div>
      {voltar}
      {jogo.estreia && avisoEstreia}
      {jogo.tipo === "ROLETA" && <RoletaBlack key={jogo.id} jogo={{ ...jogo, assinante: c.assinante }} aoTerminar={atualizar} />}
      {jogo.tipo === "RASPADINHA" && <RaspadinhaBlack key={jogo.id} jogo={jogo} aoTerminar={atualizar} />}
      {jogo.tipo === "CAIXA" && <CaixasBlack key={jogo.id} jogos={[jogo]} aoAtualizar={atualizar} />}
    </div>
  );
}

function ForaDoAr() {
  return <p className="jogo-palco p-8 text-center text-sm text-zinc-600">Esse jogo está fora do ar no momento. Volte já já!</p>;
}

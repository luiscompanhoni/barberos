"use client";

/**
 * Pede a jogada ao servidor (que decide e grava o premio) e guarda a chave de idempotencia no aparelho ate a
 * animacao terminar. Se a conexao cair no meio, tentar de novo usa a MESMA chave (nao gasta outra jogada);
 * se a pagina atualizar, a jogada volta do servidor como "pendente" e e revelada de novo.
 */
import { useCallback, useRef, useState } from "react";
import { api, ErroApi } from "@/lib/cliente-api";
import type { JogadaCliente } from "@/lib/jogos/tipos";
import { som } from "./som";

const chaveSalva = (jogoId: string) => `bb-jogada:${jogoId}`;

function lerChave(jogoId: string) {
  try { return sessionStorage.getItem(chaveSalva(jogoId)); } catch { return null; }
}
function gravarChave(jogoId: string, v: string | null) {
  try { if (v) sessionStorage.setItem(chaveSalva(jogoId), v); else sessionStorage.removeItem(chaveSalva(jogoId)); } catch { /* ok */ }
}
function novaChave() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export type Jogar = () => Promise<JogadaCliente>;

/**
 * `jogoId` do jogo; `jogar` opcional substitui a chamada padrao (ex.: link da campanha, sem login);
 * `revelarNoServidor` = false quando nao ha sessao (campanha).
 */
export function useJogada(jogoId: string, o: { jogar?: Jogar; revelarNoServidor?: boolean; estreia?: boolean } = {}) {
  const [jogada, setJogada] = useState<JogadaCliente | null>(null);
  const [pedindo, setPedindo] = useState(false);
  const [erro, setErro] = useState("");
  const ocupado = useRef(false);
  const chaveEmUso = useRef<string | null>(null);
  const aviso = useRef<{ id: string; envio: Promise<void> } | null>(null);

  const pedir = useCallback(async (): Promise<JogadaCliente | null> => {
    if (ocupado.current) return null; // clique repetido: ignora
    ocupado.current = true;
    som.destravar();
    setErro("");
    setPedindo(true);
    // Campanhas usam o token do convite no servidor e não compartilham a chave da área do cliente.
    // A estreia acontece uma vez por jogo e conta. A mesma chave vale em qualquer aba ou aparelho.
    const chave = o.jogar ? null : o.estreia ? `estreia-${jogoId}` : chaveEmUso.current ?? lerChave(jogoId) ?? novaChave();
    if (chave && !o.estreia) {
      chaveEmUso.current = chave;
      gravarChave(jogoId, chave);
    }
    try {
      for (let tentativa = 0; ; tentativa++) {
        try {
          const j = o.jogar ? await o.jogar() : await api<JogadaCliente>(`/api/cliente/jogos/${jogoId}/jogar`, { method: "POST", body: { chave, estreia: o.estreia === true } });
          setJogada(j);
          return j;
        } catch (e) {
          // Sem resposta (rede caiu): tenta de novo com a mesma chave; erro da regra (sem jogadas...) nao repete.
          if (e instanceof ErroApi || tentativa >= 2) throw e;
          await new Promise((r) => setTimeout(r, 800 * (tentativa + 1)));
        }
      }
    } catch (e) {
      if (chave && e instanceof ErroApi && e.codigo === "chave") {
        chaveEmUso.current = null;
        gravarChave(jogoId, null);
      }
      setErro(e instanceof ErroApi ? e.message : "A conexão caiu. Tente de novo para continuar a mesma jogada.");
      return null;
    } finally {
      setPedindo(false);
      ocupado.current = false;
    }
  }, [jogoId, o]);

  /** Retoma uma jogada que o servidor devolveu como pendente (pagina atualizada no meio da animacao). */
  const retomar = useCallback((j: JogadaCliente) => {
    if (!o.jogar) chaveEmUso.current = lerChave(jogoId);
    setJogada(j);
  }, [jogoId, o.jogar]);

  /** A animacao terminou: avisa o servidor e libera a chave. */
  const revelar = useCallback(async (j: JogadaCliente) => {
    if (o.revelarNoServidor === false) return;
    if (aviso.current?.id === j.id) return aviso.current.envio;
    if (chaveEmUso.current && chaveEmUso.current === lerChave(jogoId)) gravarChave(jogoId, null);
    chaveEmUso.current = null;
    const envio = api(`/api/cliente/jogadas/${j.id}/revelar`, { method: "POST" }).then(() => {}, () => {
      if (aviso.current?.id === j.id) aviso.current = null;
    });
    aviso.current = { id: j.id, envio };
    await envio;
  }, [jogoId, o.revelarNoServidor]);

  const limpar = useCallback(() => setJogada(null), []);

  return { jogada, pedindo, erro, pedir, retomar, revelar, limpar, setErro };
}

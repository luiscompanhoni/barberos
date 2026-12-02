"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { CAMINHO_MEUS_HORARIOS } from "@/lib/auth/destino";
import { BotaoInstalarAppCliente } from "@/components/notificacoes/BotaoInstalarAppCliente";

const login = "/c/entrar?confirmar=1&conta=cliente&voltar=" + encodeURIComponent(CAMINHO_MEUS_HORARIOS);
const endpoint = "/api/stories/jornada";

export function AcessoStories({ clienteAutenticado }: { clienteAutenticado: boolean }) {
  const sessao = useRef<string | null>(null);
  const aberturaEnviada = useRef(false);
  const transicao = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const destino = clienteAutenticado ? CAMINHO_MEUS_HORARIOS : login;

  function avisar(evento: "abertura" | "continuar" | "parar") {
    sessao.current ??= crypto.randomUUID();
    return fetch(endpoint, {
      method: "POST", credentials: "same-origin", keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(evento === "parar" ? { evento } : { evento, visita: sessao.current }),
      signal: AbortSignal.timeout(5000),
    });
  }

  useEffect(() => {
    function abrir() {
      if (document.visibilityState !== "visible" || aberturaEnviada.current) return;
      aberturaEnviada.current = true;
      void avisar("abertura").catch(() => {});
    }
    abrir();
    document.addEventListener("visibilitychange", abrir);
    return () => document.removeEventListener("visibilitychange", abrir);
  }, []);

  async function continuar(acompanhar: boolean) {
    if (transicao.current) return;
    transicao.current = true;
    setEnviando(true);
    setFalhou(false);
    try {
      if (!(await avisar(acompanhar ? "continuar" : "parar")).ok) throw new Error("Preferência indisponível");
      window.location.assign(destino);
    } catch {
      transicao.current = false;
      setEnviando(false);
      setFalhou(true);
    }
  }

  return <div className="space-y-5">
    <div className="space-y-3">
      <p className="text-base text-zinc-600">Entra com tua conta da Black. Depois, adiciona o app à tela inicial do celular e abre pelo ícone.</p>
      <p className="text-sm text-zinc-600" id="aviso-acompanhamento-stories">
        Com teu aceite, a Black registra as telas que tu visitas e a primeira abertura pelo app instalado por 30 dias.{" "}
        <a className="underline underline-offset-2" href="/privacidade">Política de privacidade</a>
      </p>
      <button type="button" className="btn-primario w-full" disabled={enviando} onClick={() => void continuar(true)}
        aria-describedby="aviso-acompanhamento-stories">
        {enviando ? "Abrindo o app…" : "Continuar com acompanhamento"}<ArrowRight size={18} aria-hidden="true" />
      </button>
      <button type="button" className="btn w-full" disabled={enviando} onClick={() => void continuar(false)}>Entrar sem acompanhamento</button>
      {falhou && <p className="text-sm text-red-600" role="alert">Não deu pra salvar tua escolha. Tenta de novo.</p>}
    </div>
    <BotaoInstalarAppCliente />
  </div>;
}

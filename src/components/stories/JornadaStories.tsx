"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { rotaStories } from "@/lib/stories/rotas";

export function JornadaStories({ temCookie, areaCliente = false }: { temCookie: boolean; areaCliente?: boolean }) {
  const caminho = usePathname();
  const anterior = useRef<string | null>(null);
  const enviando = useRef(new Set<string>());
  const desativado = useRef(false);

  useEffect(() => {
    const rota = rotaStories(caminho);
    if (!rota) return;
    const modoApp = window.matchMedia("(display-mode: standalone)");
    function registrar() {
      const standalone = areaCliente && (modoApp.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
      if (desativado.current || (!temCookie && !standalone) || document.visibilityState !== "visible") return;
      const chave = `${rota}:${standalone}`;
      if (anterior.current === chave || enviando.current.has(chave)) return;
      enviando.current.add(chave);
      void fetch("/api/stories/jornada", {
        method: "POST", credentials: "same-origin", keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ evento: "rota", rota, standalone }),
        signal: AbortSignal.timeout(5000),
      }).then(async resposta => {
        if (!resposta.ok) return;
        const dados = await resposta.json() as { acompanhando: boolean };
        desativado.current = !dados.acompanhando;
        anterior.current = chave;
      }).catch(() => {}).finally(() => enviando.current.delete(chave));
    }

    registrar();
    document.addEventListener("visibilitychange", registrar);
    modoApp.addEventListener("change", registrar);
    return () => {
      document.removeEventListener("visibilitychange", registrar);
      modoApp.removeEventListener("change", registrar);
    };
  }, [areaCliente, caminho, temCookie]);
  return null;
}

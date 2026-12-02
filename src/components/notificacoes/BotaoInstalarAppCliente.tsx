"use client";

import { Download, Share } from "lucide-react";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { assinarInstalacao, estadoInstalacao, estadoInstalacaoServidor, instalarApp } from "@/lib/pwa/instalacao";
import { registrarApp } from "@/lib/pwa/push-cliente";

export function BotaoInstalarAppCliente() {
  const estado = useSyncExternalStore(assinarInstalacao, estadoInstalacao, estadoInstalacaoServidor);
  const idAjuda = useId();
  const [ajuda, setAjuda] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [linkManual, setLinkManual] = useState("");

  useEffect(() => {
    if (window.isSecureContext && "serviceWorker" in navigator) void registrarApp().catch(() => {});
  }, []);

  if (!estado.carregado || estado.instalado) return null;

  async function abrirInstalacao() {
    if (estado.navegadorInterno || estado.ios || !estado.podeInstalar || !estado.seguro) {
      setAjuda(aberta => !aberta);
      return;
    }
    setOcupado(true);
    try {
      if (await instalarApp() !== "accepted") setAjuda(true);
    } catch {
      setAjuda(true);
    } finally {
      setOcupado(false);
    }
  }

  async function copiarLink() {
    const link = window.location.href;
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
    } catch {
      setLinkManual(link);
    }
  }

  return <section className="cartao space-y-3" aria-label="Instalação do app da Black Barber">
    <button type="button" className="btn-primario w-full" onClick={abrirInstalacao} disabled={ocupado}
      aria-expanded={ajuda} aria-controls={idAjuda}>
      <Download size={18} aria-hidden="true" /> {ocupado ? "Abrindo instalação…" : "INSTALAR APP"}
    </button>
    <div id={idAjuda} hidden={!ajuda} className="space-y-3 text-sm text-zinc-600">
      {estado.navegadorInterno && <p>
        Abre os três pontinhos do Instagram ou do app em que tu estás e toca em <strong>Abrir no navegador</strong>.
        Se essa opção não aparecer, copia o link e cola no {estado.ios ? "Safari" : "Chrome"}.
      </p>}
      {estado.ios
        ? <p>No Safari, toca em <Share size={16} className="inline" aria-hidden="true" /> <strong>Compartilhar</strong> e escolhe <strong>Adicionar à Tela de Início</strong>. Ativa <strong>Abrir como App da Web</strong> se aparecer e toca em <strong>Adicionar</strong>.</p>
        : <p>No Chrome, abre o menu e toca em <strong>Instalar app</strong> ou <strong>Adicionar à tela inicial</strong>.</p>}
      {estado.navegadorInterno && <div className="space-y-2">
        <button type="button" className="btn" onClick={copiarLink}>Copiar link</button>
        {copiado && <p role="status">Link copiado.</p>}
        {linkManual && <input aria-label="Link do app" className="campo w-full" value={linkManual} readOnly
          onFocus={e => e.currentTarget.select()} />}
      </div>}
    </div>
  </section>;
}

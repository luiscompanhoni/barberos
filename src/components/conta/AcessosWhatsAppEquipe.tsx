"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/cliente-api";
import { PAPEIS_EQUIPE } from "./acessos-tipos";
import type { PerfilWhatsApp } from "@/lib/whatsapp/equipe/permissoes";

type Acesso = {
  id: string; tipo: "usuario" | "limpeza"; nome: string; telefone: string;
  perfil: PerfilWhatsApp; apto: boolean; ativo: boolean;
};

export function AcessosWhatsAppEquipe() {
  const [acessos, setAcessos] = useState<Acesso[] | null>(null);
  const [erro, setErro] = useState("");
  const [alterando, setAlterando] = useState(false);
  function carregar() {
    return api<Acesso[]>("/api/whatsapp/equipe").then(lista => { setAcessos(lista); setErro(""); }).catch(e => setErro(e.message));
  }
  useEffect(() => { void carregar(); }, []);

  async function alternar(a: Acesso) {
    setAlterando(true);
    setErro("");
    try {
      await api("/api/whatsapp/equipe", { method: "PATCH", body: { id: a.id, tipo: a.tipo, ativo: !a.ativo } });
      await carregar();
    } catch (e) { setErro((e as Error).message); }
    finally { setAlterando(false); }
  }

  return (
    <section className="cartao space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="titulo-marca text-xl">Leonel para a equipe</h2>
        <button type="button" className="btn" disabled={alterando} onClick={() => void carregar()}>Atualizar</button>
      </div>
      <p className="text-sm text-zinc-500">Os cadastros da equipe entram automaticamente depois de confirmar o celular. Aqui tu pode desligar um acesso ou liberar alguém da limpeza.</p>
      {erro && <p role="alert" className="text-sm text-red-500">{erro}</p>}
      {!acessos && !erro && <p role="status">Carregando acessos…</p>}
      {acessos?.length === 0 && <p className="text-sm">Nenhuma pessoa cadastrada.</p>}
      <ul className="divide-y divide-zinc-500/20">
        {acessos?.map(a => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-medium">{a.nome}</p>
              <p className="text-sm text-zinc-500">{a.perfil === "LIMPEZA" ? "Limpeza" : PAPEIS_EQUIPE[a.perfil]} · {a.telefone || "Sem número"}</p>
              {!a.apto && <p className="text-sm text-zinc-500">Confira o cadastro e a verificação do número.</p>}
            </div>
            <button type="button" role="switch" aria-checked={a.ativo}
              aria-label={`Acesso de ${a.nome} pelo WhatsApp`} disabled={alterando || (!a.ativo && !a.apto)}
              onClick={() => void alternar(a)} className="btn">
              {a.ativo ? "Ativo" : "Desativado"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

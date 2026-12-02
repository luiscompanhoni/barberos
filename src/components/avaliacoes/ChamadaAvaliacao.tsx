"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { api } from "@/lib/cliente-api";

export function ChamadaAvaliacao() {
  const [convite, setConvite] = useState<{ primeiraVisita: boolean } | null>(null);
  useEffect(() => {
    let ativa = true;
    api<{ convite: { respondida: boolean; expirada: boolean; primeiraVisita: boolean } | null }>("/api/cliente/avaliacoes")
      .then(r => { if (ativa && r.convite && !r.convite.respondida && !r.convite.expirada) setConvite(r.convite); }).catch(() => {});
    return () => { ativa = false; };
  }, []);
  if (!convite) return null;
  return <Link href="/c/avaliacoes" className="cartao-destaque flex items-center gap-3 p-4"><Star className="shrink-0 text-ouro" size={24} /><span><strong className="block">{convite.primeiraVisita ? "Como foi sua primeira visita?" : "Como foi seu atendimento?"}</strong><span className="text-sm text-zinc-600">Sua avaliação é interna. Seu nome fica oculto para o barbeiro.</span></span></Link>;
}

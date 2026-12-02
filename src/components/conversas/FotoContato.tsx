"use client";

import { useState } from "react";

export function FotoContato({ id, nome, canal }: { id: string; nome: string; canal: "WHATSAPP" | "INSTAGRAM" }) {
  const [indisponivel, setIndisponivel] = useState(false);
  const iniciais = nome.match(/\p{L}[\p{L}'’-]*/gu)?.slice(0, 2).map(palavra => palavra[0]).join("").toUpperCase() || "·";
  return <span aria-hidden="true" className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-800 text-xs font-semibold text-zinc-100">
    {iniciais}
    {canal === "WHATSAPP" && !indisponivel && (
      // A rota privada depende da sessão da equipe.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={`/api/conversas/${encodeURIComponent(id)}/foto`} alt="" loading="lazy" decoding="async"
        className="absolute inset-0 size-full object-cover" onError={() => setIndisponivel(true)} />
    )}
  </span>;
}

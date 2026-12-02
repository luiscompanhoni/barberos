"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { enviarCampeonato } from "./cliente";

export function FormularioCampeonato({ filhos, dados, texto, classe = "grid gap-3", desabilitado = false }: {
  filhos?: ReactNode; dados: (form: FormData) => Record<string, unknown>; texto: string; classe?: string; desabilitado?: boolean;
}) {
  const router = useRouter();
  const [estado, setEstado] = useState<{ enviando?: boolean; erro?: string; mensagem?: string }>({});
  return <form className={classe} aria-busy={estado.enviando} onSubmit={async evento => {
    evento.preventDefault();
    const form = evento.currentTarget;
    setEstado({ enviando: true });
    const r = await enviarCampeonato(dados(new FormData(form)));
    if (!r.ok) { setEstado({ erro: r.erro }); return; }
    setEstado({ mensagem: r.dica ?? "Salvo." });
    if (!r.dica) router.refresh();
  }}>
    {filhos}
    <button className="botao justify-self-start" type="submit" disabled={estado.enviando || desabilitado}>{estado.enviando ? "Salvando…" : texto}</button>
    {estado.erro && <p role="alert" className="text-sm text-red-500">{estado.erro}</p>}
    {estado.mensagem && <p role="status" className="text-sm text-[var(--muted)]">{estado.mensagem}</p>}
  </form>;
}

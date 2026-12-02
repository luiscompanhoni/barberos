export async function enviarCampeonato(dados: Record<string, unknown>): Promise<{ ok: true; dica?: string } | { ok: false; erro: string }> {
  try {
    const r = await fetch("/api/campeonato", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados) });
    const corpo = await r.json() as { ok?: boolean; erro?: string; dica?: string };
    if (!r.ok || !corpo.ok) return { ok: false, erro: corpo.erro ?? "Não foi possível concluir a operação." };
    return { ok: true, dica: corpo.dica };
  } catch {
    return { ok: false, erro: "Conexão indisponível. Tente novamente." };
  }
}

export const exibirNumero = (n: number) => n.toLocaleString("pt-BR");
export const exibirData = (d: Date | string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(d));
export const exibirHora = (d: Date | string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(d));

export function dataDaEntrada(valor: FormDataEntryValue | null) {
  const s = String(valor ?? "");
  return s ? `${s}:00-03:00` : "";
}

import { competenciaResposta, MINIMO_AVALIACOES, type NotaCliente } from "./regras";

export type Periodos = Record<string, { quantidade: number; soma: number }>;
type Resposta = NotaCliente & { id: string; clienteId: string; criadaEm: Date; publicada: boolean; lotePublicacao?: number | null };

/** O histórico publicado é irreversível: não redistribui lotes nem reabre competências antigas. */
export function planejarLotes(respostas: Resposta[], periodosAnteriores: unknown) {
  const ordenadas = [...respostas].sort((a, b) => +a.criadaEm - +b.criadaEm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const filas: Resposta[][] = [];
  const proximoPorCliente = new Map<string, number>();
  let primeiroIncompleto = 0;
  for (const resposta of ordenadas.filter(r => !r.publicada)) {
    // Visitas repetidas aguardam no próximo lote sem segurar os outros clientes.
    const posicao = Math.max(primeiroIncompleto, proximoPorCliente.get(resposta.clienteId) ?? 0);
    const lote = filas[posicao] ??= [];
    lote.push(resposta);
    proximoPorCliente.set(resposta.clienteId, posicao + 1);
    if (posicao === primeiroIncompleto && lote.length === MINIMO_AVALIACOES) primeiroIncompleto++;
  }
  const lotes = filas.slice(0, primeiroIncompleto);
  if (!lotes.length) return null;
  const periodos: Periodos = {};
  if (!periodosAnteriores || typeof periodosAnteriores !== "object" || Array.isArray(periodosAnteriores)) {
    throw new Error("Histórico de avaliações inválido; a publicação requer conferência.");
  }
  for (const [mes, valor] of Object.entries(periodosAnteriores)) {
    const v = valor as Partial<Periodos[string]> | null;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes) || !v || typeof v.quantidade !== "number" || typeof v.soma !== "number"
      || !Number.isSafeInteger(v.quantidade) || !Number.isSafeInteger(v.soma) || v.quantidade < 0 || v.quantidade % MINIMO_AVALIACOES
      || v.soma < v.quantidade || v.soma > v.quantidade * 5) {
      throw new Error("Histórico de avaliações inválido; a publicação requer conferência.");
    }
    periodos[mes] = { quantidade: v.quantidade, soma: v.soma };
  }
  for (const lote of lotes) {
    // As respostas de meses com pouca participação esperam juntas. A quinta libera o lote inteiro.
    const mes = competenciaResposta(lote[MINIMO_AVALIACOES - 1].criadaEm);
    const anterior = periodos[mes] ?? { quantidade: 0, soma: 0 };
    periodos[mes] = { quantidade: anterior.quantidade + lote.length, soma: anterior.soma + lote.reduce((s, r) => s + r.nota, 0) };
  }
  const novas = lotes.flat();
  const historico = ordenadas.filter(r => r.publicada).sort((a, b) => (a.lotePublicacao ?? 0) - (b.lotePublicacao ?? 0));
  return { ids: novas.map(r => r.id), periodos, publicadas: [...historico, ...novas] };
}

import { precoNoHorario, type ContextoPreco } from "@/lib/assinaturas/agenda";
import type { UsoDoPlano } from "@/lib/assinaturas/regras";
import { ErroNegocio } from "@/lib/erros";
import type { AgendaNatal } from "./natal-2026";

type Duracoes = { duracaoMin: number; duracaoPlanoMin?: number | null };
type Servico = Duracoes & { servico: { id: string; nome: string }; precoCentavos: number };

export function duracaoDoServico(servico: Duracoes, assinaturaId: string | null) {
  return assinaturaId ? servico.duracaoPlanoMin ?? servico.duracaoMin : servico.duracaoMin;
}

/** Calcula o término de cada serviço e reaproveita os usos já cotados no grupo. */
export function cotarServicos(servicos: Servico[], p: {
  contexto: ContextoPreco; barbeiroId: string; inicio: number; fuso: string;
  forcarAvulso?: boolean; aceitarBloqueio?: boolean; natal?: AgendaNatal | null;
}) {
  let inicio = p.inicio;
  const usosExtras: UsoDoPlano[] = [];
  const itens = servicos.map(s => {
    const { id, nome } = s.servico;
    let regraPlano: string | null = null;
    const base = { servicoId: id, barbeiroId: p.barbeiroId, inicio, precoBase: s.precoCentavos,
      fuso: p.fuso, forcarAvulso: p.forcarAvulso, natal: p.natal, usosExtras };
    let preco;
    try {
      preco = precoNoHorario(p.contexto, base);
    } catch (e) {
      if (!p.aceitarBloqueio || !(e instanceof ErroNegocio) || e.codigo !== "regra_plano") throw e;
      regraPlano = e.message;
      const detalhes = e.detalhes as { precoAvulso: number; agendaEspecial?: true };
      preco = { assinaturaId: null, precoCentavos: detalhes.precoAvulso, nota: null,
        ...(detalhes.agendaEspecial ? { agendaEspecial: true as const } : {}) };
    }
    if (preco.assinaturaId) usosExtras.push({ id: `cotacao-${id}`, servicoId: id, inicio, futuro: inicio > Date.now() });
    const duracaoMin = duracaoDoServico(s, preco.assinaturaId);
    const fim = inicio + duracaoMin * 60_000;
    const item = { id, nome, inicio, fim, duracaoMin, regraPlano, ...preco };
    inicio = fim;
    return item;
  });
  return { itens, duracaoMin: (inicio - p.inicio) / 60_000, precoCentavos: itens.reduce((n, item) => n + item.precoCentavos, 0) };
}

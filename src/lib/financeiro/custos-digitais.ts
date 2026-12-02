import { colunaParaData, dataParaColuna } from "@/lib/agenda/tempo";
import { db } from "@/lib/db";
import { consumoIaLocal } from "./consumo-ia-local";
import { consumoAnthropic, custosAnthropic } from "./custos-anthropic";
import { CATEGORIAS_CUSTO_DIGITAL, type PainelCustosDigitais } from "./custos-digitais-tipos";
import { custosMeta } from "./custos-meta";
import { janelaMes, proximoMes } from "./despesas";

export async function painelCustosDigitais(mes: string, agora = Date.now()): Promise<PainelCustosDigitais> {
  const janela = await janelaMes(mes);
  const fim = new Date(Math.min(+janela.lt, agora));
  const [meta, anthropic, tokens, consumoLocal, registros] = await Promise.all([
    custosMeta(janela.gte, fim), custosAnthropic(janela.gte, fim),
    consumoAnthropic(janela.gte, fim), consumoIaLocal(janela.gte, fim),
    db.despesa.findMany({
      where: { categoria: { in: [...CATEGORIAS_CUSTO_DIGITAL] }, status: { in: ["PENDENTE", "PAGA"] },
        vencimento: { gte: dataParaColuna(`${mes}-01`), lt: dataParaColuna(`${proximoMes(mes)}-01`) } },
      orderBy: [{ vencimento: "desc" }, { criadoEm: "desc" }],
      select: { id: true, descricao: true, categoria: true, fornecedor: true, valorCentavos: true, vencimento: true, status: true },
    }),
  ]);
  const totais = registros.reduce((r, d) => {
    if (d.status === "PAGA") r.totalPagoCentavos += d.valorCentavos;
    else r.totalPendenteCentavos += d.valorCentavos;
    return r;
  }, { totalPagoCentavos: 0, totalPendenteCentavos: 0 });
  return {
    mes, provedores: [...meta, anthropic], consumoAnthropic: tokens, consumoLocal,
    despesas: registros.map(d => ({ ...d, vencimento: colunaParaData(d.vencimento) })), ...totais,
  };
}

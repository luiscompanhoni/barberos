export const CATEGORIAS_CUSTO_DIGITAL = ["META_MENSAGENS", "APIS"] as const;

export type ProvedorCusto = {
  provedor: string;
  estado: "disponivel" | "sem_configuracao" | "indisponivel";
  moeda: string | null;
  totalMicros: number | null;
  linhas: { nome: string; quantidade: number | null; custoMicros: number }[];
};

export type ContagemTokens = {
  totalTokens: number;
  tokensEntrada: number;
  tokensSaida: number;
  requisicoes: number;
};

export type ConsumoAnthropic = { estado: ProvedorCusto["estado"] } & {
  [K in keyof ContagemTokens]: ContagemTokens[K] | null;
};

export type PainelCustosDigitais = {
  mes: string;
  provedores: ProvedorCusto[];
  consumoAnthropic: ConsumoAnthropic;
  consumoLocal: (ContagemTokens & { desde: string }) | null;
  despesas: { id: string; descricao: string; categoria: string; fornecedor: string | null; valorCentavos: number; vencimento: string; status: string }[];
  totalPagoCentavos: number;
  totalPendenteCentavos: number;
};

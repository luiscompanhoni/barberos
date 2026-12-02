/**
 * Tipos que o servidor manda para as telas dos jogos (sem nada de servidor: as telas importam daqui).
 */

export type TipoJogo = "ROLETA" | "CAIXA" | "RASPADINHA";
export type TipoPremio = "CREDITO" | "BRINDE" | "SERVICO" | "DESCONTO" | "NADA";
export type Raridade = "COMUM" | "RARO" | "EPICO" | "LENDARIO";
export type StatusPremio = "DISPONIVEL" | "RESERVADO" | "UTILIZADO" | "EXPIRADO" | "CANCELADO";
export type OrigemJogada = "ATENDIMENTO" | "GRATIS" | "CAMPANHA" | "INDICACAO" | "ANIVERSARIO" | "ASSINATURA" | "MANUAL" | "AVALIACAO" | "ESTREIA";

export const LIMITE_NOME_PREMIO = 60;

/** Icones desenhados na tela (lista fixa). */
export const ICONES = ["dinheiro", "presente", "tesoura", "navalha", "pomada", "bebida", "coroa", "barba", "desconto", "estrela", "pente", "poste", "bigode", "nada"] as const;
export type Icone = (typeof ICONES)[number];

export type FatiaRoleta = { peso?: number; rarissimo?: boolean; valorCentavos?: number; id: string; rotulo: string; cor: string; icone: string; tipo: TipoPremio; raridade: Raridade };
export type CelulaRaspadinha = { simbolo: string; rotulo: string; icone: string };

/** O que a tela anima (decidido no servidor antes da animacao). */
export type ResultadoJogada =
  | { tipo: "ROLETA"; fatias: FatiaRoleta[]; indice: number }
  | { tipo: "CAIXA"; quantidade: number }
  | { tipo: "RASPADINHA"; grade: CelulaRaspadinha[]; vencedoras: number[] };

export type PremioCliente = {
  id: string;
  codigo: string;
  jogoId: string;
  rotulo: string;
  tipo: TipoPremio;
  raridade: Raridade;
  icone: string;
  valorCentavos: number;
  percentual: number;
  status: StatusPremio;
  expiraEm: string | null;
  criadoEm: string;
  utilizadoEm: string | null;
  hidratacaoId?: string;
  /** Horario reservado para usar o premio. */
  agendamento: { id: string; inicio: string } | null;
};

export const TIPOS_PREMIO_FINANCEIRO = ["SERVICO", "DESCONTO"] as const;
export const AVISO_PREMIO_CONFERENCIA = "Pagamento em conferência. Aguarde a confirmação antes de pagar novamente.";
export const AVISO_PREMIO_BALCAO = "Pague no balcão para aplicar o prêmio reservado ao valor do atendimento.";
export function premioFinanceiro(tipo: TipoPremio) {
  return TIPOS_PREMIO_FINANCEIRO.some(t => t === tipo);
}
export function premioParaAgendar(premios: PremioCliente[], agora = Date.now()) {
  return premios.find(p => (premioFinanceiro(p.tipo) || p.tipo === "BRINDE") && p.status === "DISPONIVEL" &&
    (!p.expiraEm || Date.parse(p.expiraEm) >= agora));
}

export type JogadaCliente = {
  id: string;
  jogoId: string;
  tipo: TipoJogo;
  vitoria: boolean;
  multiplicador: number;
  resultado: ResultadoJogada;
  premios: PremioCliente[];
  revelada: boolean;
  criadoEm: string;
};

export type VitrinePremio = { id: string; rotulo: string; tipo: TipoPremio; raridade: Raridade; icone: string; cor: string; chanceBps: number };

export type JogoCliente = {
  id: string;
  tipo: TipoJogo;
  nome: string;
  descricao: string | null;
  raridade: Raridade;
  premiosPorJogada: number;
  ativo: boolean;
  soAssinante: boolean;
  /** Bônus efetivo deste jogo para este cliente: 100 = sem bônus, 115 = +15% em dinheiro. */
  multiplicador: number;
  /** Jogadas que o cliente pode fazer agora. */
  fichas: number;
  /** Durante a estreia há uma jogada por jogo participante. */
  estreia?: boolean;
  proximaGratisEm: string | null;
  /** Como ganhar mais jogadas (textos curtos). */
  comoGanhar: string[];
  vitrine: VitrinePremio[];
  /** Roleta: as fatias na ordem da roda. */
  fatias: FatiaRoleta[];
  /** Jogada feita mas ainda nao revelada (caiu a conexao, atualizou a pagina...). */
  pendente: JogadaCliente | null;
};

export type CentralJogos = {
  jogos: JogoCliente[];
  /** Compatibilidade: só existe um bônus global quando todos os jogos têm a mesma regra. */
  multiplicador: number | null;
  assinante: boolean;
  premiosAtivos: number;
};

export const ROTULO_STATUS: Record<StatusPremio, string> = {
  DISPONIVEL: "Disponível",
  RESERVADO: "Reservado",
  UTILIZADO: "Utilizado",
  EXPIRADO: "Expirado",
  CANCELADO: "Cancelado",
};

export const ROTULO_RARIDADE: Record<Raridade, string> = { COMUM: "Comum", RARO: "Raro", EPICO: "Épico", LENDARIO: "Lendário" };

export const RESUMO_ESTREIA = "Na sua estreia, você tem um giro na roleta, uma caixa rara e uma raspadinha. Uma das três jogadas dá prêmio.";

/** "R$ 10 no saldo", "Corte grátis", "15% de desconto"... */
export function descricaoPremio(p: { tipo: TipoPremio; rotulo: string; valorCentavos: number; percentual: number }) {
  if (p.tipo === "CREDITO") return `${(p.valorCentavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} de crédito no saldo`;
  if (p.tipo === "DESCONTO") return `${p.percentual}% de desconto na comanda`;
  if (p.tipo === "SERVICO") return "Serviço grátis no próximo atendimento";
  if (p.tipo === "BRINDE") return "Retire na barbearia";
  return "Não foi dessa vez";
}

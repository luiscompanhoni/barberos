import { normalizarComando } from "./comandos";

const prefixoEquipe = /^(?:equipe\s*:\s*|\/equipe(?:\s+|$))/i;
const administracao = /\b(?:faturamento|faturei|faturou|indicadores?|relatorios?|checklist|comiss(?:ao|oes)|minha agenda|meus clientes|caixa da (?:black|loja|barbearia)|quanto entrou no caixa|(?:resultados?|receita) da (?:black|loja|barbearia)|agenda (?:geral|de (?:todos|um cliente)|da (?:black|equipe|barbearia)))\b/;
const pedidoPessoal = /\b(?:(?:meu|minha|meus|minhas) (?:planos?|assinaturas?|horarios?|reservas?|agendamentos?|marcacoes?|cortes?|pagamentos?|conta|cadastro)|(?:para|pra) mim)\b/;
const reservaSemTerceiro = /\b(?:o|a) (?:meu )?(?:horario|corte|reserva|agendamento|marcacao)(?:$| (?:de |do |da |na |no |pra |para )?(?:hoje|ontem|amanha|domingo|segunda|terca|quarta|quinta|sexta|sabado|[0-9]|das?\b|as\b|agora\b|com\b))/;
const alterarHorario = /\b(?:marc\w*|agend\w*|remarc\w*|reagend\w*|cancel\w*|mud\w*|troc\w*|apag\w*|confirm\w*)\b/;
const outraPessoa = /\b(?:cliente|para el[ea]|pra el[ea]|(?:horario|agendamento|atendimento|reserva|corte) (?:de|d[ao]) \S+)\b/;
const avisarOutraPessoa = /\b(?:mand\w*|envi\w*|avis\w*) (?:uma )?(?:mensagem|recado) (?:pro|pra|para) (?!mim\b)\S+/;
const oferecerAlternativa = /\b(?:podemos|pode|consegue|vamos|da para|da pra) oferecer\b.*\b(?:pra|para) el[ea]\b/;
const limparHorario = /\b(?:bloque\w*|desbloque\w*|liber\w*)\b.*\b(?:hora\w*|intervalo|agenda)\b/;
const produtoDisponivel = /\b(?:tem|possuem?|ainda tem)\b.{0,100}\bem estoque\b/;

export function sinaisDeEquipe(texto: string) {
  const original = texto.trim();
  const expresso = prefixoEquipe.test(original);
  const pedido = original.replace(prefixoEquipe, "");
  const t = normalizarComando(pedido);
  const querProduto = produtoDisponivel.test(t);
  const gestao = administracao.test(t) || limparHorario.test(t) || (!querProduto && /\bestoque\b/.test(t));
  const aviso = avisarOutraPessoa.test(t);
  const pessoal = !gestao && (pedidoPessoal.test(t) || querProduto || (!aviso && reservaSemTerceiro.test(t)));
  const ajuda = /^(?:comandos|quais (?:sao )?(?:os )?comandos|ajuda (?:da|de) equipe)$/.test(t) || (expresso && !t);
  const interno = expresso || gestao || ajuda || (!pessoal && ((alterarHorario.test(t) && (outraPessoa.test(t) || aviso)) || oferecerAlternativa.test(t)));
  return { pedido, expresso, pessoal, ajuda, interno };
}

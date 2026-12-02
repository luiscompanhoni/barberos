import type { IdentidadeWhatsAppEquipe } from "./acessos";
import { normalizarComando } from "./comandos";
import { permiteNoWhatsApp } from "./permissoes";

export function respostaDeConversa(texto: string, identidade: IdentidadeWhatsAppEquipe): string | null {
  const t = normalizarComando(texto).replace(/[,.!?:;]+|\p{Emoji_Presentation}|\uFE0F/gu, " ").replace(/\s+/g, " ").trim();
  const nome = identidade.nome.trim().split(/\s+/)[0];
  const vocativo = nome ? `, ${nome}` : "";
  const saudacao = /^(oi+|ola|opa|fala|e ai|bom dia|boa tarde|boa noite|tudo bem)(?: (?:leo|leonel|bonitao|irmao|mano|cara|meu amigo|tudo bem|tudo certo|beleza))*$/.exec(t);
  if (saudacao || /^(?:teste|testando|ta ai)$/.test(t)) {
    const horario = saudacao?.[1];
    const abertura = horario === "bom dia" ? "Bom dia" : horario === "boa tarde" ? "Boa tarde" : horario === "boa noite" ? "Boa noite" : "Opa";
    return `${abertura}${vocativo}! Tudo bem? Me diz no que posso te ajudar.`;
  }
  if (/^(?:bugou|travou|deu (?:erro|problema))(?: ai| aqui| de novo)?$/.test(t)) return "Tô por aqui. Se alguma resposta saiu errada, me diz qual pedido ficou pendente que eu confiro de novo.";
  if (/^(?:consigo|posso mandar|posso enviar)$/.test(t)) return "Fechou. Pode mandar por aqui.";
  if (/^(?:valeu|obrigad[oa]|show|beleza|blz|fechou|perfeito|ok|ta bom)(?: (?:leo|leonel|irmao|mano))?$/.test(t)) return "Fechou! Tô por aqui.";
  if (/^(?:ja vou|eu vou|vou) (?:fazer|ajustar|alterar|resolver|conferir)\b/.test(t)) return "Fechou. Se precisar de ajuda, me chama.";

  if (/^(?:ajuda|comandos|o que (?:tu|voce) (?:faz|pode fazer|consegue fazer)|quais (?:sao )?(?:os )?comandos)$/.test(t)) {
    if (identidade.perfil === "LIMPEZA") return "Posso conferir teu checklist. Quer ver as tarefas de hoje?";
    if (identidade.perfil === "BARBEIRO") return "Posso conferir tua agenda, comissão e checklist. Também posso bloquear ou liberar um intervalo teu. O que tu precisa agora?";
    const gestao = permiteNoWhatsApp(identidade.perfil, "indicadores") ? " Também consulto estoque e resultados da Black." : "";
    return `Posso consultar a agenda e ajudar com reservas.${gestao} O que tu precisa agora?`;
  }

  if (/^(?:(?:me )?(?:manda|envia|passa) )?(?:o )?link(?: ai)?$/.test(t)) return "Qual link tu precisa?";
  return null;
}

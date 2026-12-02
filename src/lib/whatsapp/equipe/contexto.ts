import type { IdentidadeWhatsAppEquipe } from "./acessos";

export type MensagemContextoEquipe = { role: "user" | "assistant"; content: string };

type ContextoEquipe = {
  escopo: string;
  expiraEm: number;
  mensagens: MensagemContextoEquipe[];
};

const VALIDADE_MS = 10 * 60_000;
const LIMITE_CONTATOS = 128;
const LIMITE_MENSAGENS = 8;
const LIMITE_TEXTO = 400;

const g = globalThis as unknown as { contextoWhatsAppEquipe?: Map<string, ContextoEquipe> };
const pendentes = (g.contextoWhatsAppEquipe ??= new Map());

function escopo(i: IdentidadeWhatsAppEquipe) {
  return JSON.stringify([
    i.telefone, i.acessoId, i.revisao, i.perfil, i.sessao?.usuarioId,
    i.sessao?.sessaoVersao ?? 0, i.sessao?.barbeiroId, i.pessoaId,
  ]);
}

export function mesmaIdentidadeEquipe(a: IdentidadeWhatsAppEquipe, b: IdentidadeWhatsAppEquipe) {
  return escopo(a) === escopo(b);
}

export function lerContextoEquipe(i: IdentidadeWhatsAppEquipe): MensagemContextoEquipe[] {
  const anterior = pendentes.get(i.telefone);
  if (!anterior) return [];
  if (anterior.escopo !== escopo(i) || anterior.expiraEm <= Date.now()) {
    limparContextoEquipe(i);
    return [];
  }
  return anterior.mensagens;
}

/** Guarda só a conversa necessária para completar um pedido interno. */
export function guardarContextoEquipe(i: IdentidadeWhatsAppEquipe, entrada: string, pergunta: string) {
  const mensagens: MensagemContextoEquipe[] = [
    ...lerContextoEquipe(i),
    { role: "user", content: entrada.slice(0, LIMITE_TEXTO) },
    { role: "assistant", content: pergunta.slice(0, LIMITE_TEXTO) },
  ];
  const agora = Date.now();
  for (const [numero, item] of pendentes) if (item.expiraEm <= agora) pendentes.delete(numero);
  limparContextoEquipe(i);
  if (pendentes.size >= LIMITE_CONTATOS) {
    const maisAntigo = pendentes.keys().next().value;
    if (maisAntigo !== undefined) pendentes.delete(maisAntigo);
  }
  pendentes.set(i.telefone, { escopo: escopo(i), expiraEm: agora + VALIDADE_MS, mensagens: mensagens.slice(-LIMITE_MENSAGENS) });
}

export function limparContextoEquipe(i: IdentidadeWhatsAppEquipe) {
  pendentes.delete(i.telefone);
}

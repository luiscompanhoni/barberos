import { z } from "zod";

export const CAMPANHA_CHECKLIST_DEZEMBRO = "BLACK_DEZEMBRO_2026";

export const dentroDoChecklistDezembro = (data: string) =>
  /^2026-12-(0[1-9]|[12][0-9]|3[01])$/.test(data) && data !== "2026-12-25";

export const chaveChecklistDezembro = (pessoaId: string, data: string) => `dezembro-2026:${pessoaId}:${data}`;

export const retornoChecklistSchema = z.object({
  situacao: z.enum(["NAO_FEITO", "SEM_OPORTUNIDADE", "AJUDA"]),
  nota: z.string().trim().min(3).max(280),
}).strict();

export type RetornoChecklist = z.infer<typeof retornoChecklistSchema>;
export const ROTULOS_RETORNO: Record<RetornoChecklist["situacao"], string> = {
  NAO_FEITO: "Não consegui fazer",
  SEM_OPORTUNIDADE: "Sem oportunidade",
  AJUDA: "Preciso de ajuda",
};

export function lerRetornoChecklist(valor: unknown): RetornoChecklist | null {
  const r = retornoChecklistSchema.safeParse(valor);
  return r.success ? r.data : null;
}

export function textoChecklistDezembro(p: { nome: string; titulos: string[]; link: string }) {
  const itens = p.titulos.map((t, i) => `${i + 1}. ${t}`).join("\n");
  return `Fala, ${p.nome.trim().split(/\s+/)[0]}! Aqui é o Leonel, no lembrete automático da Black.\n\nTeu checklist de hoje\n${itens}\n\nAbre teu link pessoal pra marcar o que fez, contar o que travou ou pedir ajuda.\n${p.link}`;
}

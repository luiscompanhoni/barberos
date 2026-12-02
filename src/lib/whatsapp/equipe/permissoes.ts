export const PERFIS_WHATSAPP = ["DONO", "GERENTE", "LIDER", "RECEPCAO", "BARBEIRO", "LIMPEZA"] as const;
export type PerfilWhatsApp = (typeof PERFIS_WHATSAPP)[number];

const balcao = ["agenda_todos", "marcar", "cancelar", "propor_remarcacao", "audio"] as const;
const gestao = [...balcao, "indicadores", "estoque", "relatorios"] as const;
export type PermissaoWhatsApp = (typeof gestao)[number] | "agenda_propria" | "comissao_propria" | "checklist" | "bloquear" | "liberar";

const permissoes: Record<PerfilWhatsApp, readonly PermissaoWhatsApp[]> = {
  DONO: gestao,
  GERENTE: gestao,
  LIDER: gestao,
  RECEPCAO: balcao,
  BARBEIRO: ["agenda_propria", "comissao_propria", "checklist", "bloquear", "liberar"],
  LIMPEZA: ["checklist"],
};

export function permiteNoWhatsApp(perfil: PerfilWhatsApp, operacao: PermissaoWhatsApp): boolean {
  return permissoes[perfil]?.includes(operacao) === true;
}

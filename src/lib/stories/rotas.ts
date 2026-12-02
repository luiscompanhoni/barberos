export const COOKIE_STORIES = "black_stories";

const paginas = {
  "/c/entrar": "login",
  "/c": "inicio",
  "/c/agendar": "agenda",
  "/c/planos": "planos",
  "/c/perfil": "perfil",
  "/c/premios": "premios",
  "/c/notificacoes": "notificacoes",
  "/c/jogos": "jogos",
  "/c/roleta": "jogos",
} as const;

export const ROTAS_STORIES = ["login", "inicio", "agenda", "planos", "perfil", "premios", "notificacoes", "jogos"] as const;
export type RotaStories = (typeof ROTAS_STORIES)[number];

export const rotuloRotaStories: Record<RotaStories, string> = {
  login: "Login", inicio: "Início", agenda: "Agendamento", planos: "Planos", perfil: "Perfil", premios: "Prêmios",
  notificacoes: "Notificações", jogos: "Jogos",
};

/** Mede só telas previstas. Identificadores e parâmetros da URL ficam fora da jornada. */
export function rotaStories(caminho: string): RotaStories | null {
  if (caminho.startsWith("/c/jogos/")) return "jogos";
  return Object.hasOwn(paginas, caminho) ? paginas[caminho as keyof typeof paginas] : null;
}

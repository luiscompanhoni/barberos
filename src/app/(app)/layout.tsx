import { AvisosAgenda } from "@/components/notificacoes/AvisosAgenda";
import { habilitado as estudioHabilitado } from "@/lib/estudio/http";
import { redirect } from "next/navigation";
import { AcessoProvider } from "@/components/AcessoContexto";
import { permissoesDoUsuario } from "@/lib/auth/permissoes";
import { GESTAO, sessaoAtual } from "@/lib/auth/sessao";
import { Navegacao } from "@/components/Navegacao";
import { TransicaoCrm } from "@/components/visual/TransicaoCrm";
import { AbasPainel } from "@/components/AbasPainel";
import { provedorWhatsApp } from "@/lib/whatsapp/canal";
import { configuracao } from "@/lib/agenda/carregar";
import { contarPendentes } from "@/lib/estornos/servico";
import { TopoWorkspace } from "@/components/navegacao/TopoWorkspace";
import { RegistroApp } from "@/components/notificacoes/RegistroApp";
import { AberturaBlack } from "@/components/visual/AberturaBlack";
import { apareceNoMenuCampeonato } from "@/lib/campeonato/menu";
import { ofertaDezembroEmHomologacao } from "@/lib/oferta-dezembro/config";

export async function generateMetadata() {
  const s = await sessaoAtual();
  const black = s?.papel === "BARBEIRO" || s?.papel === "LIDER";
  return {
    title: black ? "Black Barber · Equipe" : "BarberOS",
    appleWebApp: { capable: true, title: black ? "Black Equipe" : "BarberOS", statusBarStyle: "black" as const },
    manifest: black ? "/manifest-equipe.webmanifest" : "/manifest-gestao.webmanifest",
    icons: black ? { icon: "/brand/black/icon-192.png", apple: "/brand/black/apple-touch-icon.png" }
      : { icon: "/pwa/icon.svg?v=barberos-01", apple: "/pwa/apple-touch-icon.png?v=barberos-01" },
  };
}

export default async function LayoutApp({ children }: LayoutProps<"/">) {
  const s = await sessaoAtual();
  if (!s) redirect("/entrar");
  if (s.papel === "CLIENTE") redirect("/c");
  const permissoes = await permissoesDoUsuario(s);
  const appBlack = s.papel === "BARBEIRO" || s.papel === "LIDER";

  const links =
    s.papel === "BARBEIRO" || s.papel === "LIDER"
      ? [
          ...(s.barbeiroId ? [{ href: "/minha-agenda", rotulo: "Minha agenda" }] : []),
          { href: "/recepcao", rotulo: "Barbearia hoje" },
          { href: "/comandas", rotulo: "Comandas" },
          { href: "/financeiro", rotulo: "Financeiro" },
          { href: "/campanhas-equipe", rotulo: "Campanhas e bônus" },
          { href: "/expediente", rotulo: "Meus horários" },
          ...(s.barbeiroId ? [{ href: `/indicadores/barbeiro/${s.barbeiroId}`, rotulo: "Meus números" }] : []),
        ]
      : [
          { href: "/painel", rotulo: "Visão geral" },
          { href: "/recepcao", rotulo: "Recepção" },
          { href: "/caixa", rotulo: "Caixa" },
          { href: "/conversas", rotulo: "Conversas" },
          { href: "/comandas", rotulo: "Comandas" },
          { href: "/semana", rotulo: "Semana" },
          { href: "/assinaturas", rotulo: "Assinaturas" },
          { href: "/clientes", rotulo: "Clientes" },
          { href: "/estoque", rotulo: "Estoque" },
          { href: "/financeiro", rotulo: "Financeiro" },
          ...(GESTAO.includes(s.papel) ? [{ href: "/campanhas-equipe", rotulo: "Campanhas da equipe" }] : []),
          { href: "/checklist", rotulo: "Checklist" },
          { href: "/jogos", rotulo: "Jogos" },
          ...(permissoes.resultado ? [{ href: "/indicadores", rotulo: "Indicadores" }] : []),
          ...(permissoes.folha || permissoes.comissao ? [{ href: "/rh", rotulo: "RH" }] : []),
          ...(GESTAO.includes(s.papel)
            ? [
                { href: "/campanhas", rotulo: "Campanhas" },
                { href: "/recrutamento", rotulo: "Recrutamento" },
                { href: "/planos", rotulo: "Planos" },
                { href: "/expediente", rotulo: "Horários" },
                { href: "/equipe", rotulo: "Configurações" },
              ]
            : []),
          ...(s.papel === "DONO"
            ? [
                { href: "/whatsapp", rotulo: "WhatsApp" },
                { href: "/auditoria", rotulo: "Auditoria" },
                ...(provedorWhatsApp() === "simulador" ? [{ href: "/simulador", rotulo: "Simulador" }] : []),
              ]
            : []),
        ];

  if (s.barbeiroId) links.unshift({ href: "/meu-dia", rotulo: "Meu dia" });
  if (permissoes.reunioes && ["DONO", "GERENTE", "LIDER"].includes(s.papel)) {
    links.splice(1, 0, { href: "/reunioes", rotulo: "Reuniões" });
  }
  links.push({ href: "/desempenho", rotulo: "Presença e desempenho" });
  if (s.barbeiroId || ["DONO", "GERENTE", "LIDER"].includes(s.papel)) {
    links.push({ href: "/avaliacoes", rotulo: "Avaliações dos clientes" });
  }
  if (s.papel === "DONO") links.push({ href: "/recompras", rotulo: "Recompra e custos" });
  if (s.papel === "DONO" && process.env.AGENTES_HABILITADOS === "true") links.push({ href: "/agentes", rotulo: "Agentes da Black" });
  if (await apareceNoMenuCampeonato(s)) links.push({ href: "/campeonato", rotulo: "Campeonato" });
  if (estudioHabilitado()) links.push({ href: "/estudio", rotulo: "Black Estúdio" });
  links.push({ href: "/cultura-black", rotulo: "Cultura Black" });
  links.push({ href: "/notificacoes", rotulo: "App e notificações" });

  // Selo de pendencias no menu: pedidos de estorno esperando quem aprova.
  const selos: Record<string, number> = permissoes.estorno ? { "/financeiro": await contarPendentes() } : {};
  const cfg = await configuracao();

  return (
    <div className={`gestao-shell black-workspace ${appBlack ? "black-app black-sereno" : "crm-workspace"} flex min-h-full flex-1 flex-col lg:flex-row`}>
      <RegistroApp area="equipe" usuarioId={s.usuarioId} />
      {(s.barbeiroId || GESTAO.includes(s.papel)) && <AvisosAgenda key={s.usuarioId} />}
      <Navegacao nome={s.nome} papel={s.papel} links={links} selos={selos} nomeBarbearia={cfg.nomeBarbearia} />
      <div className="black-workspace-content">
        <TopoWorkspace links={links} nome={s.nome} />
      <main id="conteudo-principal" tabIndex={-1} className="black-workspace-main">
        <AbasPainel links={links} chave={s.usuarioId} ofertaDezembroAtiva={ofertaDezembroEmHomologacao()} />
        {appBlack && <AberturaBlack area="barbeiro" />}
        {cfg.agendaExternaAtiva && <p className="cartao-destaque mb-5 text-sm" role="status">O app do cliente agenda diretamente no BarberOS. Durante a transição, confira também os horários do Cash Barber antes de oferecer uma reserva pelo atendimento; as duas agendas ainda não são sincronizadas.</p>}
        <AcessoProvider valor={{ papel: s.papel, permissoes }}>{appBlack ? children : <TransicaoCrm>{children}</TransicaoCrm>}</AcessoProvider>
      </main>
      </div>
    </div>
  );
}

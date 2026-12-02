import { notFound } from "next/navigation";
import { CampeonatoTela } from "@/components/campeonato/CampeonatoTela";
import { exigirSessao } from "@/lib/auth/sessao";
import { habilitado } from "@/lib/campeonato/campanha";
import { carregarPainelCampeonato } from "@/lib/campeonato/painel";
import { ErroNegocio } from "@/lib/erros";

export default async function Page({ searchParams }: PageProps<"/campeonato">) {
  if (!habilitado()) notFound();
  const s = await exigirSessao();
  const [painel, params] = await Promise.all([carregarPainelCampeonato(s).catch(e => {
    if (e instanceof ErroNegocio && (e.status === 403 || e.status === 404)) return null;
    throw e;
  }), searchParams]);
  if (!painel || (painel.tipo === "configuracao" && s.papel !== "DONO")) notFound();
  const status = typeof params.instagram === "string" ? params.instagram : null;
  return <CampeonatoTela painel={painel} donoId={painel.tipo === "configuracao" || painel.tipo === "dono" ? s.usuarioId : undefined} instagramStatus={status} />;
}

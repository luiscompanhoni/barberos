import Link from "next/link";
import { redirect } from "next/navigation";
import { CampanhasTela } from "@/components/campanhas/CampanhasTela";
import { GESTAO, sessaoAtual } from "@/lib/auth/sessao";

export const dynamic = "force-dynamic";

/** Segmentos, capacidade da agenda e campanhas em lotes (dono e gerente). */
export default async function Campanhas() {
  const s = await sessaoAtual();
  if (!s || !GESTAO.includes(s.papel)) redirect("/");
  return <div className="space-y-4">
    <nav aria-label="Campanhas do Instagram">
      <Link href="/campanhas/stories" className="btn">Acompanhar link do Story</Link>
    </nav>
    <CampanhasTela />
  </div>;
}

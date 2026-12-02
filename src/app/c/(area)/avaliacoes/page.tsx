import { AvaliacaoCliente } from "@/components/avaliacoes/AvaliacaoCliente";
import { exigirCliente } from "@/lib/auth/sessao";

export const dynamic = "force-dynamic";
export default async function AvaliarVisita({ searchParams }: { searchParams: Promise<{ convite?: string | string[] }> }) {
  await exigirCliente();
  const { convite } = await searchParams;
  const conviteId = typeof convite === "string" ? convite : undefined;
  return <AvaliacaoCliente key={conviteId ?? "lista"} conviteId={conviteId} />;
}

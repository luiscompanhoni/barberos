import { redirect } from "next/navigation";
import { ConversasTela } from "@/components/conversas/ConversasTela";
import { GESTAO, sessaoAtual } from "@/lib/auth/sessao";

export default async function Conversas({ searchParams }: PageProps<"/conversas">) {
  const s = (await sessaoAtual())!;
  if (s.papel === "BARBEIRO") redirect("/");
  const passagem = (await searchParams).abrir;
  const abrir = typeof passagem === "string" && /^[a-z0-9_-]{8,48}$/i.test(passagem) ? passagem : null;
  return <ConversasTela key={abrir} podeConvidar={GESTAO.includes(s.papel)} abrir={abrir} />;
}

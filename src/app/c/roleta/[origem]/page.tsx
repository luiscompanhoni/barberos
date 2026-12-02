import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { RoletaDivulgacao } from "@/components/jogos/roleta/RoletaDivulgacao";
import { origemDaDivulgacao } from "@/lib/jogos/divulgacao-regras";
import { clienteVerificadoDaDivulgacao, donoDoGiroIndividual, girarDivulgacao, vitrineDivulgacao } from "@/lib/jogos/divulgacao";
import { COOKIE_GIRO_DIVULGACAO, lerGiroDivulgacao } from "@/lib/jogos/divulgacao-giro";
import { controlador } from "@/lib/lgpd/textos";

export const metadata: Metadata = { title: "Roleta Black", robots: { index: false, follow: false } };

export default async function RoletaPublica({ params, searchParams }: PageProps<"/c/roleta/[origem]">) {
  await connection();
  const { origem: caminho } = await params;
  const origem = origemDaDivulgacao(caminho);
  if (!origem) notFound();
  const gravacao = (await searchParams).modo === "gravacao";
  const clienteId = gravacao ? null : await clienteVerificadoDaDivulgacao();
  const donoId = gravacao || clienteId ? null : await donoDoGiroIndividual();
  const giro = gravacao ? null : await lerGiroDivulgacao((await cookies()).get(COOKIE_GIRO_DIVULGACAO)?.value);
  const jogo = await vitrineDivulgacao(clienteId, giro, donoId);
  if (!jogo) return <main className="mx-auto max-w-md px-5 py-16 text-center">
    <h1 className="titulo-marca text-3xl">Roleta Black</h1>
    <p className="mt-4">A roleta desta campanha está indisponível no momento.</p>
  </main>;
  const previaGravacao = gravacao ? (await girarDivulgacao(origem, null)).previa : null;
  return <RoletaDivulgacao key={gravacao ? "gravacao" : "campanha"} caminho={caminho} jogo={jogo} conectado={Boolean(clienteId)}
    previaGravacao={previaGravacao} whatsapp={gravacao ? null : (await controlador()).whatsappLink} />;
}

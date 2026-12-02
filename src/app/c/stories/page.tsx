import { Marca } from "@/components/Marca";
import { AcessoStories } from "@/components/stories/AcessoStories";
import { sessaoAtual } from "@/lib/auth/sessao";

export const metadata = {
  title: "App da Black Barber",
  description: "Acessa teus horários e instala o app da Black no celular.",
};

export default async function Stories() {
  const sessao = await sessaoAtual();
  return <main className="mx-auto w-full max-w-md space-y-5 px-5 py-12">
    <Marca nome="Black Barber" tamanho="lg" />
    <section className="cartao space-y-4">
      <h1 className="text-2xl font-bold">Teu app da Black</h1>
      <AcessoStories clienteAutenticado={sessao?.papel === "CLIENTE" && Boolean(sessao.clienteId)} />
    </section>
  </main>;
}

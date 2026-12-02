import Link from "next/link";
import { redirect } from "next/navigation";
import { GESTAO, sessaoAtual } from "@/lib/auth/sessao";
import { urlSite } from "@/lib/dominios";
import { relatorioStories } from "@/lib/stories/servico";
import { rotuloRotaStories } from "@/lib/stories/rotas";

export const dynamic = "force-dynamic";

const numero = new Intl.NumberFormat("pt-BR");
const data = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
function Hora({ em }: { em: Date }) {
  return <time dateTime={em.toISOString()}>{data.format(em)}</time>;
}

export default async function StoriesPage() {
  const sessao = await sessaoAtual();
  if (!sessao || !GESTAO.includes(sessao.papel)) redirect("/");

  const relatorio = await relatorioStories();
  const link = new URL("/c/stories", urlSite()).href;
  const totais = [
    { rotulo: "Aberturas registradas", quantidade: relatorio.aberturas },
    { rotulo: "Jornadas acompanhadas", quantidade: relatorio.navegadoresAcompanhados },
    { rotulo: "Contas identificadas", quantidade: relatorio.contasConfirmadas },
    { rotulo: "Uso como app confirmado", quantidade: relatorio.appInstaladoConfirmado },
  ];

  return (
    <div className="space-y-5">
      <header className="crm-page-header space-y-2">
        <Link href="/campanhas" className="text-sm underline">Campanhas</Link>
        <h1 className="titulo-marca text-3xl">Link do Story</h1>
        <p className="text-sm text-zinc-500">Acompanhe os últimos 30 dias, do acesso ao link até a primeira abertura do app instalado.</p>
      </header>

      <section className="cartao space-y-2" aria-labelledby="link-publico-story">
        <h2 id="link-publico-story" className="font-semibold">Endereço para o adesivo de link</h2>
        <a href={link} className="break-all text-sm text-ouro underline" target="_blank" rel="noreferrer">{link}</a>
      </section>

      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {totais.map(({ rotulo, quantidade }) => <div key={rotulo} className="cartao p-3">
          <dt className="text-sm">{rotulo}</dt>
          <dd className="text-xl font-semibold tabular-nums">{numero.format(quantidade)}</dd>
        </div>)}
      </dl>

      <section className="cartao space-y-3" aria-labelledby="passos-story">
        <h2 id="passos-story" className="font-semibold">Telas visitadas</h2>
        {relatorio.etapas.length > 0 ? <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {relatorio.etapas.map(({ rota, visitas }) => <div key={rota} className="flex items-center justify-between gap-2 rounded-lg border border-zinc-500/20 px-3 py-2 text-sm">
            <dt>{rotuloRotaStories[rota]}</dt>
            <dd className="font-semibold tabular-nums">{numero.format(visitas)}</dd>
          </div>)}
        </dl> : <p className="text-sm text-zinc-500">Nenhuma tela visitada foi registrada.</p>}
      </section>

      <section className="cartao space-y-3" aria-labelledby="contas-story">
        <div className="space-y-1">
          <h2 id="contas-story" className="font-semibold">Trajeto por cliente</h2>
          <p className="text-sm text-zinc-500">O uso instalado é confirmado quando o cliente abre o app pelo ícone com a conta conectada.</p>
        </div>
        {relatorio.clientes.length > 0 ? <div className="overflow-x-auto">
          <table className="w-full min-w-xl text-left text-sm">
            <caption className="sr-only">Trajetos das contas identificadas pelo link do Story</caption>
            <thead>
              <tr className="text-zinc-500">
                <th scope="col" className="w-1/4 py-2 pr-3">Cliente</th>
                <th scope="col" className="py-2 pr-3">Telas recentes</th>
                <th scope="col" className="w-1/4 py-2">Uso instalado</th>
              </tr>
            </thead>
            <tbody>
              {relatorio.clientes.map(cliente => <tr key={cliente.clienteId} className="border-t border-zinc-500/20 align-top">
                <th scope="row" className="py-3 pr-3 font-medium">
                  {cliente.nome}
                  {cliente.telefoneFinal && <span className="block text-xs font-normal text-zinc-500">Telefone final {cliente.telefoneFinal}</span>}
                </th>
                <td className="py-3 pr-3">
                  {cliente.rotas.length > 0 ? <ol className="space-y-1">
                    {cliente.rotas.map(({ rota, em }, i) => <li key={`${rota}-${em.toISOString()}-${i}`}>
                      {rotuloRotaStories[rota]} <span className="text-xs text-zinc-500">· <Hora em={em} /></span>
                    </li>)}
                  </ol> : <span className="text-zinc-500">Sem tela registrada</span>}
                </td>
                <td className="py-3">
                  {cliente.instalouEm ? <>
                    <span className="block font-medium">Confirmado</span>
                    <span className="text-xs text-zinc-500"><Hora em={cliente.instalouEm} /></span>
                  </> : <span className="text-zinc-500">Aguardando confirmação</span>}
                </td>
              </tr>)}
            </tbody>
          </table>
          {relatorio.contasConfirmadas > relatorio.clientes.length && <p className="mt-3 text-xs text-zinc-500">
            Exibindo até {numero.format(relatorio.limiteClientes)} contas recentes.
          </p>}
        </div> : <p className="text-sm text-zinc-500">Nenhuma conta foi identificada pelo link.</p>}
      </section>
    </div>
  );
}

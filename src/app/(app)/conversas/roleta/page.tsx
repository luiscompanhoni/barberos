import Link from "next/link";
import { redirect } from "next/navigation";
import { GESTAO, sessaoAtual } from "@/lib/auth/sessao";
import { urlSite } from "@/lib/dominios";
import { divulgacaoAtiva } from "@/lib/jogos/divulgacao-config";
import { rotaDivulgacao } from "@/lib/jogos/divulgacao";
import { LINKS_ROLETA, type OrigemDivulgacao } from "@/lib/jogos/divulgacao-regras";
import { relatorioDivulgacao } from "@/lib/jogos/divulgacao-relatorio";

const origens = Object.keys(LINKS_ROLETA) as OrigemDivulgacao[];
const hora = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

export default async function RoletaLeonel({ searchParams }: PageProps<"/conversas/roleta">) {
  const sessao = await sessaoAtual();
  if (!sessao || !GESTAO.includes(sessao.papel)) redirect("/conversas");
  const busca = await searchParams;
  const origem = busca.origem === "BLACK" ? "BLACK" : "RADIO";
  const numero = Number(busca.pagina);
  const pagina = Number.isSafeInteger(numero) && numero > 0 && numero < 100_000 ? numero : 1;
  const dados = await relatorioDivulgacao(origem, pagina);
  const etapas = [
    ["Navegadores que abriram", dados.visitas], ["Pessoas identificadas", dados.participantes], ["Giraram", dados.giros],
    ["Ganharam", dados.ganhos], ["Agendaram", dados.reservas], ["Compareceram", dados.presencas],
    ["Novos que compareceram", dados.novos], ["Resgataram", dados.resgates],
  ] as const;
  return <main className="space-y-5">
    <header className="crm-page-header space-y-2">
      <Link href="/conversas" className="text-sm underline">Conversas</Link>
      <h1 className="titulo-marca text-3xl">Leonel · Roleta da campanha</h1>
      <nav className="crm-subtabs flex flex-wrap gap-2" aria-label="Origem da campanha">
        {origens.map(chave => <Link key={chave} href={`?origem=${chave}`} aria-current={origem === chave ? "page" : undefined}>
          {LINKS_ROLETA[chave].nome}
        </Link>)}
      </nav>
    </header>
    <section className="cartao space-y-1" aria-label="Endereço do canal">
      <h2 className="font-semibold">Link de {dados.nome}</h2>
      {!divulgacaoAtiva() && <p className="text-sm">A campanha está desativada.</p>}
      <a href={new URL(rotaDivulgacao(origem), urlSite()).href} className="break-all underline" target="_blank" rel="noreferrer">
        {new URL(rotaDivulgacao(origem), urlSite()).href}
      </a>
    </section>
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {etapas.map(([rotulo, n]) => <div className="cartao p-3" key={rotulo}><dt>{rotulo}</dt><dd className="text-xl font-bold">{n}</dd></div>)}
    </dl>
    <p className="text-sm text-zinc-500">O primeiro link que liberou o giro define a origem. As etapas após a identificação contam cada cliente uma vez.</p>
    {dados.linhas.length ? <div className="overflow-x-auto">
      <table className="w-full min-w-xl text-left">
        <thead><tr>{["Cliente", "Identificação", "Última etapa", "Acompanhamento"].map(label => <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
        <tbody>{dados.linhas.map(linha => <tr key={linha.clienteId} className="border-t">
          <th scope="row" className="p-2 text-left">{linha.nome}</th>
          <td className="p-2">{hora.format(linha.identificouEm)}</td>
          <td className="p-2">{linha.etapa}</td>
          <td className="p-2">
            <span>{linha.respondeu ? "Respondeu ao Leonel" : linha.contatou ? "Contato iniciado" : linha.falhaNoEnvio ? "Envio sem confirmação" : linha.ajuda ? "Aceitou ajuda" : "Sem ajuda automática"}</span>
            {linha.conversaId && <Link className="block underline" href={`/conversas?abrir=${encodeURIComponent(linha.conversaId)}`}>Abrir conversa</Link>}
          </td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="cartao">Nenhuma pessoa identificada por este link.</p>}
    <nav className="flex gap-3" aria-label="Paginação">
      {pagina > 1 && <Link href={`?origem=${origem}&pagina=${pagina - 1}`}>Anterior</Link>}
      {pagina * 50 < dados.participantes && <Link href={`?origem=${origem}&pagina=${pagina + 1}`}>Próxima</Link>}
    </nav>
  </main>;
}

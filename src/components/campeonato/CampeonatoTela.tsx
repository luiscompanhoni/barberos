"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { PainelCampeonato } from "@/lib/campeonato/painel";
import { ApuracaoCampeonato } from "./ApuracaoCampeonato";
import { CampeonatoConfiguracao } from "./CampeonatoConfiguracao";
import { ConferenciaReels, ContaInstagramCampeonato, MeusReels } from "./CampeonatoReels";
import { FormularioCampeonato } from "./FormularioCampeonato";
import { exibirData, exibirHora, exibirNumero } from "./cliente";

type Linha = { nome: string; posicao: number | null; views?: number };
type Dono = Extract<PainelCampeonato, { tipo: "dono" }>;
const retorno = { conectado: "Conta autorizada pela Meta.", cancelado: "Autorização cancelada.", falha: "A conexão não foi concluída. Confira a conta e as permissões." };

function Ranking({ titulo, linhas }: { titulo: string; linhas: Linha[] }) {
  return <div>
    <h3 className="mb-2 text-sm font-semibold text-[var(--muted)]">{titulo}</h3>
    <ol className="grid gap-1">
      {linhas.map((linha, n) => <li className="flex items-center gap-3 rounded-lg border border-[var(--line)] px-3 py-2" key={`${linha.nome}-${n}`}>
        <span className="text-sm font-semibold tabular-nums text-[var(--muted)]">{linha.posicao === null ? "—" : `${linha.posicao}º`}</span>
        <span className="min-w-0 flex-1 break-words text-sm font-medium">{linha.nome}</span>
        {linha.views !== undefined && <span className="text-sm tabular-nums">{exibirNumero(linha.views)}</span>}
      </li>)}
    </ol>
  </div>;
}

function PlacarDono({ painel }: { painel: Dono }) {
  const router = useRouter();
  useEffect(() => {
    if (!painel.info.publicadoEm || painel.info.encerradoEm) return;
    const interval = window.setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 60_000);
    return () => window.clearInterval(interval);
  }, [painel.info.publicadoEm, painel.info.encerradoEm, router]);
  const placar = painel.metricas.placar;
  const falta = +new Date(painel.info.fim) + 7 * 86_400_000 > +painel.agora;
  const views = painel.viewsBlack;
  return <section className="cartao grid gap-5">
    <div><h2 className="text-lg font-semibold">Placar do dono</h2><p className="text-sm text-[var(--muted)]">Visualizações validadas até a última leitura. {placar.pendentes} Reels em conferência.</p></div>
    <div className="grid gap-4 md:grid-cols-2"><Ranking titulo="Duplas" linhas={placar.duplas} /><Ranking titulo="Individual" linhas={placar.individual} /></div>
    <p className="text-sm"><strong>{placar.classificados} de 6</strong> participantes atingiram o piso.</p>
    <details className="border-t border-[var(--line)] pt-3"><summary className="cursor-pointer font-semibold">Vínculos da equipe</summary>
      <ul className="mt-2 grid gap-1 text-sm">{painel.pessoas.map(p => {
        const conta = painel.contas.find(a => a.chave === p.id);
        return <li key={p.id}>{p.nome} · {conta ? `@${conta.username}${conta.expiraEm && +new Date(conta.expiraEm) > +painel.agora && !conta.falha ? " · Conectado" : " · Manual"}` : "Aguardando cadastro"}</li>;
      })}</ul>
    </details>
    <details className="border-t border-[var(--line)] pt-3"><summary className="cursor-pointer font-semibold">Resultado no perfil da Black</summary>
      <dl className="my-3 grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-[var(--muted)]">Base em 30 dias</dt><dd>{painel.baseViews === null ? "A conferir" : exibirNumero(painel.baseViews)}</dd></div>
        <div><dt className="text-[var(--muted)]">Última leitura da conta</dt><dd>{views === null ? "Aguardando dados" : exibirNumero(views)}{painel.viewsBlackEm ? ` · ${exibirHora(painel.viewsBlackEm)}` : ""}</dd></div>
      </dl>
      <FormularioCampeonato texto="Salvar resultado da Black" dados={f => ({ op: "resultado", dados: { viewsBlack: f.get("views") === "" ? null : Number(f.get("views")),
        contatos: Number(f.get("contatos")), agendados: Number(f.get("agendados")), atendidos: Number(f.get("atendidos")),
      } })} filhos={<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {[["views", "Views em 30 dias", views], ["contatos", "Contatos da campanha", painel.contatos], ["agendados", "Agendamentos", painel.agendados], ["atendidos", "Atendimentos", painel.atendidos]].map(([id, titulo, valor]) =>
          <label className="grid gap-1 text-sm" key={id}>{titulo}<input className="input w-full" type="number" step={1} min={0} name={String(id)} defaultValue={valor ?? ""} required={id !== "views"} /></label>)}
      </div>} />
    </details>
    {painel.info.publicadoEm && !painel.info.encerradoEm && <details className="border-t border-[var(--line)] pt-3"><summary className="cursor-pointer font-semibold">Boletim e fechamento</summary>
      <div className="mt-3 grid gap-3">
        <p className="text-sm text-[var(--muted)]">Use as pistas para o grupo. Os dados ao vivo ficam reservados ao dono.</p>
        <FormularioCampeonato texto="Ver pista sobre as duplas" dados={() => ({ op: "dica", tipo: "DUPLAS_PROXIMAS" })} />
        <FormularioCampeonato texto="Ver pista sobre o piso" dados={() => ({ op: "dica", tipo: "PISO_COLETIVO" })} />
        <FormularioCampeonato texto="Homologar resultado final" dados={() => ({ op: "encerrar" })} desabilitado={falta || placar.pendentes > 0} />
        {falta && <p className="text-sm text-[var(--muted)]">O fechamento abre sete dias após a última semana.</p>}
      </div>
    </details>}
    {!!painel.ultimosEnvios.length && <p className="text-sm text-[var(--muted)]">{painel.ultimosEnvios.map(e => `${e.estado.toLowerCase()} ${e._count._all}`).join(" · ")}</p>}
  </section>;
}

function Regulamento() {
  return <details className="cartao"><summary className="cursor-pointer font-semibold">Regulamento</summary>
    <ul className="mt-3 grid list-disc gap-2 pl-5 text-sm text-[var(--muted)]">
      <li>Um Reel de cada integrante e um Collab da dupla pela Black por semana. Grave em horário combinado e confirme a inscrição pelo link.</li>
      <li>O placar usa as views orgânicas dos primeiros sete dias. Um Collab vale uma vez e divide as views entre os dois integrantes.</li>
      <li>Vídeos antigos, republicações e engajamento pago ficam fora. Cliente identificável aparece com autorização.</li>
      <li>A dupla campeã leva R$ 500 no total se os seis atingirem o piso. Compartilhamentos confirmados desempatarão quando forem comparáveis.</li>
      <li>O checklist é individual e vale R$ 250. O revisor avalia as tarefas do dono. A equipe vê o boletim toda segunda-feira.</li>
    </ul>
  </details>;
}

export function CampeonatoTela({ painel, donoId, instagramStatus }: { painel: PainelCampeonato; donoId?: string; instagramStatus: string | null }) {
  const info = painel.tipo === "configuracao" ? null : painel.info;
  const status = instagramStatus && Object.hasOwn(retorno, instagramStatus) ? retorno[instagramStatus as keyof typeof retorno] : null;
  return <div className="mx-auto grid w-full max-w-6xl gap-4">
    <header className="grid gap-1 pb-1">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Campeonato Black Barber</h1>
      {info && <p className="text-sm text-[var(--muted)]">{info.encerradoEm ? "Resultado final" : info.publicadoEm ? "Campeonato publicado" : "Rascunho"} · {exibirData(info.inicio)} a {exibirData(new Date(+new Date(info.fim) - 1))}</p>}
      {status && <p role="status" className="text-sm">{status}</p>}
    </header>
    {painel.tipo === "configuracao" ? <CampeonatoConfiguracao painel={painel} donoId={donoId} />
      : painel.tipo === "revisor" ? <section className="cartao grid gap-2"><h2 className="text-lg font-semibold">Revisão independente</h2>
        <p className="text-sm text-[var(--muted)]">Valide as tarefas do dono pelo checklist, com os mesmos critérios da equipe.</p>
        <Link className="botao justify-self-start" href="/checklist">Abrir checklist</Link>
        <Ranking titulo="Apuração do checklist" linhas={painel.checklist} />
        <p className="text-sm text-[var(--muted)]">{painel.homologado ? "Checklist homologado." : "O resultado do checklist é divulgado após a conferência independente."}</p>
        {!painel.homologado && <FormularioCampeonato texto="Homologar checklist" dados={() => ({ op: "homologar-checklist" })} desabilitado={!painel.podeHomologar} />}
      </section>
      : <>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="cartao"><p className="text-sm text-[var(--muted)]">Prêmio de visualizações</p><p className="text-xl font-semibold">R$ 500</p></div>
          <div className="cartao"><p className="text-sm text-[var(--muted)]">Piso por participante</p><p className="text-xl font-semibold">{painel.info.pisoViews > 0 ? exibirNumero(painel.info.pisoViews) : "Após o ensaio"}</p></div>
          <div className="cartao"><p className="text-sm text-[var(--muted)]">Meta do perfil da Black</p><p className="text-xl font-semibold">{exibirNumero(painel.info.metaViews)}</p></div>
        </div>
        {painel.tipo === "dono" && !painel.info.publicadoEm && <>
          <CampeonatoConfiguracao painel={painel} donoId={donoId} />
          <section className="cartao grid gap-2"><h2 className="text-lg font-semibold">Publicação</h2>
            <p className="text-sm text-[var(--muted)]">{painel.publicarHabilitado ? "A publicação trava o cadastro das duplas, as regras e o calendário." : "Disponível após a validação da prévia."}</p>
            <FormularioCampeonato texto="Publicar campeonato" dados={() => ({ op: "publicar" })} desabilitado={!painel.publicarHabilitado} /></section>
        </>}
        {painel.tipo === "dono" && <PlacarDono painel={painel} />}
        <section className="cartao grid gap-4">
          <div><h2 className="text-lg font-semibold">{painel.publicado?.final ? "Resultado final" : "Boletim semanal"}</h2>
            {painel.tipo === "participante" && <p className="text-sm text-[var(--muted)]">Sua dupla · {painel.dupla.join(" e ")}</p>}
            <p className="text-sm text-[var(--muted)]">{painel.publicado ? `Corte em ${exibirData(painel.publicado.corteEm)} · ${painel.publicado.posicoes.classificados} de 6 atingiram o piso` : "O primeiro boletim sai na segunda-feira após a largada."}</p></div>
          {painel.publicado && <div className="grid gap-4 md:grid-cols-2"><Ranking titulo="Duplas" linhas={painel.publicado.posicoes.duplas} /><Ranking titulo="Individual" linhas={painel.publicado.posicoes.individual} />
            {!!painel.publicado.checklist?.length && <Ranking titulo="Checklist" linhas={painel.publicado.checklist} />}</div>}
          {painel.publicado?.final && !painel.publicado.checklist && <p className="text-sm text-[var(--muted)]">Checklist aguardando conferência independente.</p>}
          {painel.publicado?.final && <p className="text-sm">{painel.publicado.vencedoras.length ? `Prêmio de views · ${painel.publicado.vencedoras.join(" / ")}${painel.publicado.vencedoras.length > 1 ? " dividem o prêmio" : " venceu"}.` : "Prêmio de views sem pagamento pelo piso coletivo."}</p>}
        </section>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <ContaInstagramCampeonato destino="PESSOAL" conta={painel.conta} configurado={painel.instagramConfigurado} encerrado={!!painel.info.encerradoEm} agora={painel.agora} />
          {painel.tipo === "dono" && <ContaInstagramCampeonato destino="BLACK" conta={painel.contaBlack} configurado={painel.instagramConfigurado} encerrado={!!painel.info.encerradoEm} agora={painel.agora} />}
        </div>
        <MeusReels painel={painel} />
        {painel.tipo === "dono" && <><ConferenciaReels painel={painel} /><ApuracaoCampeonato painel={painel} /></>}
        <section className="cartao grid gap-2"><h2 className="text-lg font-semibold">Lembrete do Leonel</h2>
          <p className="text-sm text-[var(--muted)]">{painel.aceitaLembrete ? "Você aceitou receber o lembrete diário e o boletim semanal por WhatsApp." : "Ative se quiser receber o lembrete diário e o boletim semanal por WhatsApp."}</p>
          <FormularioCampeonato texto={painel.aceitaLembrete ? "Desativar lembrete" : "Ativar lembrete"} dados={() => ({ op: "lembrete", aceita: !painel.aceitaLembrete })} /></section>
        <Regulamento />
      </>}
  </div>;
}

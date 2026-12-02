"use client";

import type { PainelCampeonato } from "@/lib/campeonato/painel";
import { FormularioCampeonato } from "./FormularioCampeonato";
import { dataDaEntrada, exibirHora, exibirNumero } from "./cliente";

type Dono = Extract<PainelCampeonato, { tipo: "dono" }>;
type Pessoal = Extract<PainelCampeonato, { tipo: "dono" | "participante" }>;
const contaNome = { PESSOAL: "Meu Instagram", BLACK: "Instagram da Black" };

export function ContaInstagramCampeonato({ destino, conta, configurado, encerrado, agora }: { destino: "PESSOAL" | "BLACK"; conta: Pessoal["conta"]; configurado: boolean; encerrado: boolean; agora: Date }) {
  const conectado = !!conta?.expiraEm && +new Date(conta.expiraEm) > +agora && !conta.falha;
  return <section className="cartao grid gap-3">
    <div><h2 className="text-lg font-semibold">{contaNome[destino]}</h2>
      <p className="text-sm text-[var(--muted)]">{conta ? `@${conta.username} · ${conectado ? "Conectado à Meta" : "Controle manual ou reconexão"}` : "Cadastre o perfil que vai publicar os vídeos."}</p></div>
    {!encerrado && <>
      <FormularioCampeonato classe="grid gap-2" texto="Salvar @" dados={f => ({ op: "arroba", destino, username: f.get("arroba") })}
        filhos={<label className="grid gap-1 text-sm">Arroba<input className="input w-full" name="arroba" defaultValue={conta?.username ?? (destino === "BLACK" ? "blackbarberrds" : "")} required maxLength={31} /></label>} />
      {configurado ? <a className="botao justify-self-start" href={`/api/campeonato/instagram/conectar${destino === "BLACK" ? "?destino=BLACK" : ""}`}>{conectado ? "Reconectar perfil" : "Autorizar leitura na Meta"}</a>
        : <p className="text-sm text-[var(--muted)]">Nesta instalação, registre a conferência pelos Insights do Instagram.</p>}
    </>}
    {conta?.expiraEm && <FormularioCampeonato texto="Desconectar" dados={() => ({ op: "desconectar", destino })} />}
  </section>;
}

export function MeusReels({ painel }: { painel: Pessoal }) {
  const aberto = !!painel.info.publicadoEm && !painel.info.encerradoEm;
  return <section className="cartao grid gap-3">
    <h2 className="text-lg font-semibold">Meus Reels</h2>
    {aberto && <FormularioCampeonato texto="Inscrever Reel" dados={f => ({ op: "inscrever", dados: { url: f.get("url"), publicadoEm: dataDaEntrada(f.get("publicado")),
      compartilhado: f.has("compartilhado"), participanteId: f.get("autor") || undefined,
    } })} filhos={<>
      <label className="grid gap-1 text-sm">Link do Reel<input className="input w-full" type="url" name="url" required placeholder="https://www.instagram.com/reel/…" /></label>
      <label className="grid gap-1 text-sm">Publicação no horário de São Paulo<input className="input w-full" type="datetime-local" name="publicado" required /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="compartilhado" /> Collab publicado pela Black</label>
      {painel.tipo === "dono" && <label className="grid gap-1 text-sm">Participante responsável<select className="input w-full" name="autor" defaultValue={painel.meuId ?? ""}>
        {painel.pessoas.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
      </select></label>}
    </>} />}
    {!painel.reelsPessoais.length && <p className="text-sm text-[var(--muted)]">{aberto ? "Nenhum Reel inscrito." : "As inscrições abrem na largada."}</p>}
    {painel.reelsPessoais.map(r => <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] py-2 text-sm">
      <a className="underline" href={r.url} target="_blank" rel="noopener noreferrer">{r.compartilhado ? "Collab da dupla" : "Reel individual"}</a>
      <span>{r.motivoExclusao ? `Fora do placar · ${r.motivoExclusao}` : r.conferidoEm ? "Validado" : "Aguardando conferência"}</span><span>Corte em {exibirHora(r.corte)}</span>
    </div>)}
  </section>;
}

const camposMedicao = [["views", "Visualizações"], ["likes", "Curtidas"], ["comments", "Comentários"], ["shares", "Compartilhamentos"], ["saved", "Salvamentos"], ["reach", "Alcance"], ["tempoMedioMs", "Tempo médio em ms"]] as const;

export function ConferenciaReels({ painel }: { painel: Dono }) {
  return <section className="cartao grid gap-3">
    <h2 className="text-lg font-semibold">Conferir Reels e Insights</h2>
    {!painel.metricas.reels.length && <p className="text-sm text-[var(--muted)]">Os Reels inscritos aparecem aqui.</p>}
    {painel.metricas.reels.map(r => <details key={r.id} className="border-t border-[var(--line)] pt-3">
      <summary className="cursor-pointer text-sm font-semibold">{painel.pessoas.find(p => p.id === r.participanteId)?.nome} · {r.compartilhado ? "Collab" : "Individual"} · {r.motivoExclusao ? "Fora do placar" : r.conferidoEm && r.medicao ? `${exibirNumero(r.medicao.views ?? 0)} views` : "Aguardando conferência"}</summary>
      <div className="mt-3 grid gap-3">
        <p className="text-sm"><a href={r.url} className="underline" target="_blank" rel="noopener noreferrer">Abrir Reel</a> · Corte em {exibirHora(r.corte)}{r.ultimaTentativa && ` · Última consulta em ${exibirHora(r.ultimaTentativa)}`}</p>
        {r.falha && <p className="text-sm text-[var(--muted)]">A leitura da Meta está pendente. Confira o perfil e os Insights.</p>}
        {r.motivoExclusao && <p className="text-sm text-[var(--muted)]">Motivo registrado: {r.motivoExclusao}</p>}
        {r.medicao && <div className="flex flex-wrap gap-2 text-sm text-[var(--muted)]">{camposMedicao.map(([id, titulo]) => <span key={id}>{titulo} {r.medicao![id] === null ? "—" : exibirNumero(r.medicao![id]!)}</span>)}<span>{r.medicao.origem} · {exibirHora(r.medicao.observadoEm)}</span></div>}
        {!painel.info.encerradoEm && <>
          {(!r.conferidoEm || r.motivoExclusao) && <FormularioCampeonato texto="Validar Reel orgânico" dados={() => ({ op: "conferir", reelId: r.id, motivo: null })} />}
          {!r.motivoExclusao && <FormularioCampeonato texto="Excluir do placar" dados={f => ({ op: "conferir", reelId: r.id, motivo: f.get("motivo") })}
            filhos={<label className="grid gap-1 text-sm">Motivo da exclusão<input className="input w-full" name="motivo" required minLength={4} maxLength={200} /></label>} />}
          <details><summary className="cursor-pointer text-sm font-semibold">Corrigir autoria</summary>
            <FormularioCampeonato classe="mt-3 grid gap-2" texto="Salvar autoria" dados={f => ({ op: "reatribuir", reelId: r.id, participanteId: f.get("autor"), compartilhado: f.has("black") })}
              filhos={<><label className="grid gap-1 text-sm">Responsável<select className="input w-full" name="autor" defaultValue={r.participanteId}>{painel.pessoas.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="black" defaultChecked={r.compartilhado} /> Collab publicado pela Black</label></>} />
          </details>
          <details><summary className="cursor-pointer text-sm font-semibold">Registrar captura manual</summary>
            <FormularioCampeonato classe="mt-3 grid gap-2" texto="Salvar leitura" dados={f => ({ op: "medicao", reelId: r.id, dados: {
              observadoEm: dataDaEntrada(f.get("observado")), evidencia: f.get("evidencia"),
              ...Object.fromEntries(camposMedicao.map(([id]) => [id, f.get(id) === "" ? null : Number(f.get(id))])),
            } })} filhos={<>
              <label className="grid gap-1 text-sm">Data da captura em São Paulo<input className="input w-full" name="observado" type="datetime-local" required /></label>
              <label className="grid gap-1 text-sm">Referência da captura do Insights<input className="input w-full" name="evidencia" required minLength={5} maxLength={400} /></label>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{camposMedicao.map(([id, titulo]) => <label className="grid gap-1 text-sm" key={id}>{titulo}<input className="input w-full" name={id} type="number" step={1} min={0} required={id === "views"} /></label>)}</div>
            </>} />
          </details>
        </>}
      </div>
    </details>)}
  </section>;
}

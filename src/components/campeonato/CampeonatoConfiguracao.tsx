"use client";

import type { PainelCampeonato } from "@/lib/campeonato/painel";
import { FormularioCampeonato } from "./FormularioCampeonato";

function proximaSegunda(agora: Date) {
  const hoje = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/Sao_Paulo" }).format(agora);
  const d = new Date(`${hoje}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (8 - d.getUTCDay()) % 7);
  return d.toISOString().slice(0, 10);
}

const preferidos = [["Tainan", "Otávio"], ["Jaison", "Faule"], ["Ygor", "Leonel"]];
const revisores = ["GERENTE", "RECEPCAO", "DONO"];
const simples = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function CampeonatoConfiguracao({ painel, donoId }: { painel: Extract<PainelCampeonato, { tipo: "dono" | "configuracao" }>; donoId?: string }) {
  const atual = painel.tipo === "dono" ? painel : null;
  const usuarios = painel.usuarios;
  function selecionado(par: number, lado: number) {
    if (atual) return atual.pessoas.filter(p => p.dupla === par + 1)[lado]?.usuarioId ?? "";
    if (par === 2 && lado === 0) return donoId;
    const encontrados = usuarios.filter(u => simples(u.nome.split(/\s+/)[0]) === simples(preferidos[par][lado]));
    return encontrados.length === 1 ? encontrados[0].id : "";
  }
  return <section className="cartao grid gap-4">
    <div><h2 className="text-lg font-semibold">Configurar a disputa</h2><p className="text-sm text-[var(--muted)]">Confira os seis acessos. As regras ficam fixas a partir da publicação.</p></div>
    <FormularioCampeonato texto="Salvar configuração" dados={f => {
      const [hora, min] = String(f.get("lembrete") || "09:00").split(":").map(Number);
      return { op: "salvar-config", dados: { inicio: f.get("inicio"), pisoViews: Number(f.get("piso")), metaViews: Number(f.get("meta")),
        baseViews: f.get("base") ? Number(f.get("base")) : null, revisorUsuarioId: f.get("revisor") || null,
        lembreteMinuto: hora * 60 + min, duplaUsuarios: preferidos.map((_, par) => [f.get(`dupla-${par}-0`), f.get(`dupla-${par}-1`)]),
      } };
    }} filhos={<>
      <div className="grid gap-3 sm:grid-cols-3">
        {preferidos.map((nomes, par) => <fieldset className="grid min-w-0 gap-2" key={par}>
          <legend className="mb-2 text-sm font-semibold">Dupla {par + 1}</legend>
          {nomes.map((nome, lado) => <label className="grid gap-1 text-sm" key={nome}>{nome}<select name={`dupla-${par}-${lado}`} className="input w-full" required defaultValue={selecionado(par, lado)}>
            <option value="">Selecione o acesso</option>{usuarios.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select></label>)}
        </fieldset>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Segunda-feira de início<input className="input w-full" type="date" name="inicio" required defaultValue={atual?.info.inicio.toISOString().slice(0,10) ?? proximaSegunda(painel.agora)} /></label>
        <label className="grid gap-1 text-sm">Revisor fora da disputa<select className="input w-full" name="revisor" defaultValue={atual?.revisorUsuarioId ?? ""}>
          <option value="">Escolher antes da largada</option>{usuarios.filter(u => revisores.includes(u.papel) && u.id !== donoId).map(u => <option value={u.id} key={u.id}>{u.nome}</option>)}
        </select></label>
        <label className="grid gap-1 text-sm">Base da Black em 30 dias<input className="input w-full" type="number" min={0} step={1} name="base" defaultValue={atual?.baseViews ?? ""} /></label>
        <label className="grid gap-1 text-sm">Meta da Black<input className="input w-full" type="number" min={1} step={1} required name="meta" defaultValue={atual?.info.metaViews ?? 500000} /></label>
        <label className="grid gap-1 text-sm">Piso individual de visualizações<input className="input w-full" type="number" min={0} step={1} required name="piso" defaultValue={atual?.info.pisoViews ?? 0} /></label>
        <label className="grid gap-1 text-sm">Horário de envio do Leonel<input className="input w-full" type="time" required name="lembrete"
          defaultValue={atual ? `${String(Math.floor(atual.lembreteMinuto / 60)).padStart(2,"0")}:${String(atual.lembreteMinuto % 60).padStart(2,"0")}` : "09:00"} /></label>
      </div>
    </>} />
  </section>;
}

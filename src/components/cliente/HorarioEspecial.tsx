import { Sparkles, TreePine } from "lucide-react";
import { reais } from "@/lib/cliente-api";
import estilos from "./HorarioEspecial.module.css";

const temas = {
  natal: { classe: estilos.natal, nome: "Natal", icone: TreePine },
  anoNovo: { classe: estilos.anoNovo, nome: "Ano Novo", icone: Sparkles },
};

function temaDoHorario(data: string) {
  return data === "2026-12-30" || data === "2026-12-31" ? temas.anoNovo : temas.natal;
}

export function HorarioEspecial({ data, compacto = false }: { data: string; compacto?: boolean }) {
  const { classe, nome, icone: Icone } = temaDoHorario(data);
  return (
    <span className={compacto ? estilos.rotulo : `${classe} ${estilos.rotulo} ${estilos.selo}`}>
      <Icone aria-hidden="true" size={13} className="shrink-0" />
      {compacto ? nome : `Horário especial de ${nome}`}
    </span>
  );
}

export function BotaoHorario({ hora, data, especial, onClick }: {
  hora: string; data: string; especial?: { precoCentavos: number; peloPlano: boolean }; onClick: () => void;
}) {
  if (!especial) {
    return (
      <button type="button" onClick={onClick} className="rounded-lg border border-zinc-200 bg-white py-3 text-sm font-bold transition hover:border-ouro hover:text-ouro">
        {hora}
      </button>
    );
  }

  const peloPlano = especial.peloPlano && especial.precoCentavos === 0;
  return (
    <button type="button" onClick={onClick} className={`${estilos.horario} ${temaDoHorario(data).classe}`}>
      <HorarioEspecial data={data} compacto />
      <span className={estilos.hora}>{hora}</span>
      <span className={peloPlano ? `${estilos.valor} ${estilos.plano}` : estilos.valor}>
        {peloPlano ? "Incluído no plano" : reais(especial.precoCentavos)}
      </span>
    </button>
  );
}

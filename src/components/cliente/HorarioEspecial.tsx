import { Sparkles } from "lucide-react";
import { reais } from "@/lib/cliente-api";

export function HorarioEspecial() {
  return (
    <span className="inline-flex items-center justify-center gap-1 text-[10px] font-semibold leading-tight text-red-800">
      <span aria-hidden="true" className="relative inline-block h-3.5 w-4 shrink-0">
        <span className="absolute bottom-1 left-0.5 h-2.5 w-3 -skew-x-12 rounded-tl-full rounded-tr-full bg-red-700" />
        <span className="absolute bottom-0.5 left-0 h-1 w-4 rounded-full bg-white ring-1 ring-red-200" />
        <span className="absolute right-0.5 top-0 h-1 w-1 rounded-full bg-white ring-1 ring-red-200" />
      </span>
      Horário especial
      <Sparkles aria-hidden="true" size={12} className="shrink-0 text-amber-600 motion-safe:animate-[pulse_1.6s_ease-in-out_2]" />
    </span>
  );
}

export function BotaoHorario({ hora, especial, onClick }: {
  hora: string; especial?: { precoCentavos: number; peloPlano: boolean }; onClick: () => void;
}) {
  return (
    <button onClick={onClick} className={especial
      ? "flex flex-col items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-1 py-2 text-sm font-bold text-red-950 transition hover:border-red-600"
      : "rounded-lg border border-zinc-200 bg-white py-3 text-sm font-bold transition hover:border-ouro hover:text-ouro"}>
      <span>{hora}</span>
      {especial && <><HorarioEspecial />
        <span className="text-xs">{especial.peloPlano ? "Adicional " : ""}{reais(especial.precoCentavos)}</span>
      </>}
    </button>
  );
}

import { dataLocal, minParaHhmm, minutosLocal, parseData } from "@/lib/agenda/tempo";
import { avisoAoReservar } from "@/lib/automacoes/regras";
import { temJanela24h } from "@/lib/whatsapp/canal";
import { recursoPiloto } from "@/lib/whatsapp/piloto-regras";

export function descreverData(data: string) {
  const { ano, mes, dia } = parseData(data);
  const semana = new Date(Date.UTC(ano, mes - 1, dia)).toLocaleDateString("pt-BR", { weekday: "long", timeZone: "UTC" });
  return `${semana} ${data.slice(8, 10)}/${data.slice(5, 7)}`;
}

export function descreverLembrete(ag: { inicio: Date; criadoEm: Date; status: string }, minutos: number, aceitaMensagens: boolean, jornada = false) {
  const podeAvisar = aceitaMensagens && process.env.WHATSAPP_ENVIOS_BLOQUEADOS !== "true" && (!recursoPiloto() || jornada) && !temJanela24h();
  return avisoAoReservar({ inicio: +ag.inicio, criadoEm: +ag.criadoEm, status: ag.status }, Date.now(), jornada ? 90 : minutos, podeAvisar);
}

export function resumirReserva(a: {
  id: string; inicio: Date; status: string; precoCentavos: number; assinaturaId: string | null;
  servico: { nome: string }; barbeiro: { nome: string }; antecipado: { status: string } | null;
}, fuso: string) {
  const temValor = !a.assinaturaId || a.precoCentavos > 0;
  return {
    agendamento_id: a.id,
    servico: a.servico.nome,
    barbeiro: a.barbeiro.nome,
    data: descreverData(dataLocal(a.inicio, fuso)),
    horario: minParaHhmm(minutosLocal(a.inicio, fuso)),
    confirmado: a.status === "CONFIRMADO",
    ...(a.assinaturaId ? { pelo_plano: true } : {}),
    ...(temValor ? { valor: (a.precoCentavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
      pago_antes: a.antecipado?.status === "PAGO" } : {}),
  };
}

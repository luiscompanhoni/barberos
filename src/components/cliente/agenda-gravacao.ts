import { instanteLocal } from "@/lib/agenda/tempo";
import type { FatiaRoleta } from "@/lib/jogos/tipos";
import type { AgendaGravacao } from "./AgendarTela";

const barbeiro = { id: "equipe-black", nome: "Equipe Black", cor: "#B38732", fotoVersao: 0 };
const servicos = [
  { id: "corte", nome: "Corte de cabelo", duracaoMin: 40, precoCentavos: 6500, barbeiros: [barbeiro] },
  { id: "barba", nome: "Barba", duracaoMin: 20, precoCentavos: 5000, barbeiros: [barbeiro] },
];

export function montarAgendaGravacao(premio: FatiaRoleta): AgendaGravacao {
  return {
    premio: { id: premio.id, rotulo: premio.rotulo, tipo: premio.tipo, codigo: "DEMO", expiraEm: null },
    catalogo: { nomeBarbearia: "Black Barber", janelaDias: 6, servicos, pagarAntes: false, checkout: false },
    disponibilidade(consulta) {
      const parametros = new URLSearchParams(consulta);
      const data = parametros.get("data");
      if (!data) return [];
      const ids = [parametros.get("servicoId"), ...(parametros.get("adicionais")?.split(",") ?? [])];
      const selecionados = servicos.filter(servico => ids.includes(servico.id));
      return [{
        barbeiroId: barbeiro.id,
        nome: barbeiro.nome,
        duracaoMin: selecionados.reduce((total, servico) => total + servico.duracaoMin, 0),
        precoCentavos: selecionados.reduce((total, servico) => total + servico.precoCentavos, 0),
        horarios: [540, 600, 660, 810, 900, 960, 1020].map(minuto => new Date(instanteLocal(data, minuto, "America/Sao_Paulo")).toISOString()),
      }];
    },
  };
}

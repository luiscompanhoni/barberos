import { z } from "zod";
import { auditar } from "@/lib/auditoria";
import type { Sessao } from "@/lib/auth/sessao";
import { ErroNegocio, proibido } from "@/lib/erros";
import { acessoCampeonato, exigirDonoCampeonato, obterCampeonato, transacaoCampeonato } from "./campanha";

export const zResultadoBlack = z.object({ viewsBlack: z.number().int().min(0).max(2_000_000_000).nullable(), contatos: z.number().int().min(0).max(1_000_000),
  agendados: z.number().int().min(0).max(1_000_000), atendidos: z.number().int().min(0).max(1_000_000),
}).refine(v => v.atendidos <= v.agendados && v.agendados <= v.contatos, "Confira a ordem de contatos, agendamentos e atendimentos.");

export async function registrarResultadoBlack(s: Sessao, d: z.infer<typeof zResultadoBlack>) {
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    exigirDonoCampeonato(s, c);
    await tx.campeonato.update({ where: { id: c.id }, data: { ...d, viewsBlackEm: d.viewsBlack === null ? null : new Date() } });
    await auditar(tx, s.usuarioId, "campeonato_resultado_black", "campeonato", c.id, d);
  });
}

export async function optarLembreteCampeonato(s: Sessao, aceitaLembrete: boolean) {
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    const p = acessoCampeonato(s, c).participante;
    if (!p) throw proibido();
    await tx.campeonatoParticipante.update({ where: { id: p.id }, data: { aceitaLembrete } });
    await auditar(tx, s.usuarioId, "campeonato_lembrete_preferencia", "campeonato", c.id, { aceitaLembrete });
  });
}

export const zDica = z.enum(["DUPLAS_PROXIMAS", "PISO_COLETIVO"]);
export async function gerarDicaCampeonato(s: Sessao, tipo: z.infer<typeof zDica>) {
  const c = await obterCampeonato();
  exigirDonoCampeonato(s, c);
  const { dadosDoPlacar } = await import("./boletins");
  const { db } = await import("@/lib/db");
  const { placar } = await dadosDoPlacar(db, c, new Date());
  if (tipo === "PISO_COLETIVO" && placar.classificados > 0) {
    return `${placar.classificados} de 6 já chegaram ao mínimo individual. Bora ajudar a equipe a fechar a meta.`;
  }
  const [a, b] = placar.duplas;
  if (tipo === "DUPLAS_PROXIMAS" && a?.views > 0 && b?.views > 0 && a.views - b.views <= a.views * 0.1) {
    return "Duas duplas estão próximas no placar. O próximo Reel pode mudar a ordem.";
  }
  throw new ErroNegocio("A leitura atual ainda não sustenta essa pista.", 409);
}

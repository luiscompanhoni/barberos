import { NextResponse } from "next/server";
import { z } from "zod";
import { exigirCliente } from "@/lib/auth/sessao";
import { carregarContextoPreco } from "@/lib/assinaturas/agenda";
import { cotarServicos } from "@/lib/agenda/cotacao";
import { carregarAgendaNatal } from "@/lib/agenda/natal-2026";
import { dataLocal } from "@/lib/agenda/tempo";
import { configuracao, servicoDoBarbeiro } from "@/lib/agenda/carregar";
import { ErroNegocio, rota } from "@/lib/erros";
import { parametros, zId, zInstante } from "@/lib/validacao";
import { db } from "@/lib/db";
import { incluiCorte, JOGO_HIDRATACAO } from "@/lib/jogos/hidratacao-campanha";

/**
 * Previa do preco antes de confirmar: incluso no plano, com desconto de
 * assinante ou bloqueado pela regra do plano (com o preco avulso).
 */
export const GET = rota(async (req: Request) => {
  const s = await exigirCliente();
  const q = parametros(req, z.object({ servicoId: zId, barbeiroId: zId, inicio: zInstante, remarcar: zId.optional(), premio: zId.optional(), adicionais: z.string().max(409).optional() }));
  const ids = [q.servicoId, ...(q.adicionais ? z.array(zId).max(9).parse(q.adicionais.split(",")) : [])];
  if (new Set(ids).size !== ids.length) throw new ErroNegocio("Selecione serviços diferentes.");
  const ag = q.remarcar ? await db.agendamento.findFirst({ where: { id: q.remarcar, clienteId: s.clienteId, adicionalDeId: null }, include: { adicionais: { where: { origem: "SITE", status: { not: "CANCELADO" } }, orderBy: { inicio: "asc" } } } }) : null;
  if (q.remarcar && (!ag || JSON.stringify(ids) !== JSON.stringify([ag.servicoId, ...ag.adicionais.map((a) => a.servicoId)]))) throw new ErroNegocio("Os serviços do agendamento não coincidem.", 409);
  const ignorar = ag ? [ag.id, ...ag.adicionais.map((a) => a.id)] : [];
  const [cfg, contexto, servicos, premio] = await Promise.all([
    configuracao(), carregarContextoPreco(s.clienteId, ignorar),
    Promise.all(ids.map(id => servicoDoBarbeiro(q.barbeiroId, id))),
    q.premio ? db.premioGanho.findFirst({
      where: { id: q.premio, clienteId: s.clienteId, jogoId: JOGO_HIDRATACAO, status: "DISPONIVEL",
        OR: [{ expiraEm: null }, { expiraEm: { gte: q.inicio } }] }, select: { servicoId: true },
    }) : null,
  ]);
  if (!servicos.every(sb => sb !== null)) throw new ErroNegocio("Esse barbeiro não faz todos os serviços selecionados.");
  const natal = await carregarAgendaNatal(cfg, q.barbeiroId, dataLocal(q.inicio, cfg.fuso), cfg.fuso, ignorar);
  const { itens, precoCentavos, duracaoMin } = cotarServicos(servicos, {
    contexto, barbeiroId: q.barbeiroId, inicio: +q.inicio, fuso: cfg.fuso, aceitarBloqueio: true, natal,
  });
  const hidrata = premio?.servicoId && servicos[0] && incluiCorte(servicos[0].servico.nome)
    ? itens.slice(1).find(item => item.id === premio.servicoId) : null;
  return NextResponse.json({ precoCentavos, duracaoMin, peloPlano: itens.every(item => item.assinaturaId),
    ...(hidrata ? { totalComHidratacaoCentavos: precoCentavos - hidrata.precoCentavos } : {}),
    ...(itens.some(item => item.agendaEspecial) ? { agendaEspecial: true } : {}),
    nota: itens.length === 1 ? itens[0].nota : null, bloqueio: itens.find(item => item.regraPlano)?.regraPlano ?? null });
});

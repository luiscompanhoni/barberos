import { z } from "zod";
import { auditar } from "@/lib/auditoria";
import type { Sessao } from "@/lib/auth/sessao";
import { ErroNegocio, naoEncontrado, proibido } from "@/lib/erros";
import { zInstante } from "@/lib/validacao";
import { acessoCampeonato, CONTA_BLACK, exigirAberto, exigirDonoCampeonato, obterCampeonato, transacaoCampeonato } from "./campanha";
import { normalizarUrlReelInstagram } from "./instagram";
import { corteDoReel } from "./placar";

const numero = z.number().int().min(0).max(2_000_000_000);
export const zDadosReel = z.object({
  url: z.string().max(250), publicadoEm: zInstante, compartilhado: z.boolean(), participanteId: z.string().max(60).optional(),
}).strict();
export const zMedicaoManual = z.object({
  observadoEm: zInstante, views: numero, likes: numero.nullable(), comments: numero.nullable(),
  shares: numero.nullable(), saved: numero.nullable(), reach: numero.nullable(), tempoMedioMs: numero.nullable(),
  evidencia: z.string().trim().min(5).max(400),
}).strict();

export async function inscreverReel(s: Sessao, d: z.infer<typeof zDadosReel>, agora = new Date()) {
  const url = normalizarUrlReelInstagram(d.url);
  if (!url) throw new ErroNegocio("Use o link de um Reel do Instagram.", 400);
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    const { dono, participante } = acessoCampeonato(s, c);
    exigirAberto(c);
    if (!c.publicadoEm) throw new ErroNegocio("Inscrições abrem após a publicação.", 409);
    const autor = dono && d.participanteId ? c.participantes.find(p => p.id === d.participanteId) : participante;
    if (!autor) throw proibido();
    if (d.publicadoEm < c.inicio || d.publicadoEm >= c.fim || d.publicadoEm > agora || corteDoReel(d.publicadoEm) < agora) {
      throw new ErroNegocio("Inscreva o Reel publicado durante a disputa antes do corte de sete dias.", 400);
    }
    const chave = d.compartilhado ? CONTA_BLACK : autor.id;
    if (!await tx.campeonatoConta.findUnique({ where: { campeonatoId_chave: { campeonatoId: c.id, chave } }, select: { id: true } })) {
      throw new ErroNegocio("Cadastre o Instagram de origem antes de inscrever o Reel.", 409);
    }
    const existente = await tx.campeonatoReel.findUnique({ where: { campeonatoId_shortcode: { campeonatoId: c.id, shortcode: url.shortcode } } });
    if (existente) {
      if (existente.participanteId === autor.id && existente.compartilhado === d.compartilhado) return;
      throw new ErroNegocio("Este Reel já está inscrito no campeonato.", 409);
    }
    const reel = await tx.campeonatoReel.create({ data: { campeonatoId: c.id, participanteId: autor.id,
      url: url.permalink, shortcode: url.shortcode, compartilhado: d.compartilhado, publicadoEm: d.publicadoEm,
    } });
    await auditar(tx, s.usuarioId, "campeonato_reel_inscrever", "campeonato_reel", reel.id, { compartilhado: d.compartilhado });
  });
}

export async function conferirReel(s: Sessao, reelId: string, motivo: string | null, agora = new Date()) {
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    exigirDonoCampeonato(s, c);
    exigirAberto(c);
    const reel = await tx.campeonatoReel.findFirst({ where: { id: reelId, campeonatoId: c.id } });
    if (!reel) throw naoEncontrado();
    if (!motivo && !reel.instagramMediaId && !await tx.campeonatoMedicao.count({ where: { reelId, origem: "MANUAL" } })) {
      throw new ErroNegocio("Confirme o perfil publicador pela Meta ou registre a evidência dos Insights.", 409);
    }
    await tx.campeonatoReel.update({ where: { id: reelId }, data: { conferidoEm: motivo ? null : agora, motivoExclusao: motivo } });
    await auditar(tx, s.usuarioId, motivo ? "campeonato_reel_excluir" : "campeonato_reel_validar", "campeonato_reel", reelId, { motivo });
  });
}

export async function registrarMedicaoManual(s: Sessao, reelId: string, dados: z.infer<typeof zMedicaoManual>, agora = new Date()) {
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    exigirDonoCampeonato(s, c);
    exigirAberto(c);
    const reel = await tx.campeonatoReel.findFirst({ where: { id: reelId, campeonatoId: c.id } });
    if (!reel) throw naoEncontrado();
    if (dados.observadoEm > agora || dados.observadoEm < reel.publicadoEm || dados.observadoEm > corteDoReel(reel.publicadoEm)) {
      throw new ErroNegocio("Informe o horário da captura entre a publicação e o corte de sete dias.", 400);
    }
    const origem = "MANUAL";
    await tx.campeonatoMedicao.upsert({ where: { reelId_observadoEm_origem: { reelId, observadoEm: dados.observadoEm, origem } },
      create: { reelId, origem, ...dados }, update: { ...dados, registradoEm: agora } });
    await auditar(tx, s.usuarioId, "campeonato_reel_medicao", "campeonato_reel", reelId, { ...dados, observadoEm: dados.observadoEm.toISOString() });
  });
}

export async function reatribuirReel(s: Sessao, reelId: string, participanteId: string, compartilhado: boolean) {
  await transacaoCampeonato(async tx => {
    const c = await obterCampeonato(tx);
    exigirDonoCampeonato(s, c);
    exigirAberto(c);
    if (!c.participantes.some(p => p.id === participanteId)) throw naoEncontrado("Participante");
    const reel = await tx.campeonatoReel.findFirst({ where: { id: reelId, campeonatoId: c.id } });
    if (!reel) throw naoEncontrado("Reel");
    if (reel.participanteId === participanteId && reel.compartilhado === compartilhado) return;
    const chave = compartilhado ? CONTA_BLACK : participanteId;
    if (!await tx.campeonatoConta.findUnique({ where: { campeonatoId_chave: { campeonatoId: c.id, chave } }, select: { id: true } })) {
      throw new ErroNegocio("Cadastre o Instagram de origem primeiro.", 409);
    }
    const mudouConta = (reel.compartilhado ? CONTA_BLACK : reel.participanteId) !== chave;
    if (mudouConta) await tx.campeonatoMedicao.deleteMany({ where: { reelId } });
    await tx.campeonatoReel.update({ where: { id: reelId }, data: { participanteId, compartilhado, conferidoEm: null, motivoExclusao: null,
      ...(mudouConta ? { instagramMediaId: null, ultimaTentativa: null, falha: null } : {}),
    } });
    await auditar(tx, s.usuarioId, "campeonato_reel_reatribuir", "campeonato_reel", reelId, {
      anterior: { participanteId: reel.participanteId, compartilhado: reel.compartilhado }, participanteId, compartilhado, mudouConta,
    });
  });
}

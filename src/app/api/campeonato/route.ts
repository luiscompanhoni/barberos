import { NextResponse } from "next/server";
import { z } from "zod";
import { exigirOrigemAutenticacao } from "@/lib/auth/http-cliente";
import { exigirSessao } from "@/lib/auth/sessao";
import { ErroNegocio, proibido, rota } from "@/lib/erros";
import { db } from "@/lib/db";
import { corpo } from "@/lib/validacao";
import { encerrarCampeonato, homologarChecklist, participantesComBarbeiro } from "@/lib/campeonato/boletins";
import { acessoCampeonato, exigirAberto, exigirCampeonatoHabilitado, obterCampeonato, publicarCampeonato, salvarCampeonato, zConfigCampeonato } from "@/lib/campeonato/campanha";
import { registrarTarefaInaplicavel } from "@/lib/campeonato/checklist";
import { desconectarInstagram, salvarArroba } from "@/lib/campeonato/instagram-store";
import { gerarDicaCampeonato, optarLembreteCampeonato, registrarResultadoBlack, zDica, zResultadoBlack } from "@/lib/campeonato/operacao";
import { conferirReel, inscreverReel, registrarMedicaoManual, reatribuirReel, zDadosReel, zMedicaoManual } from "@/lib/campeonato/reels";
import { registrarVendaPlanoCampeonato } from "@/lib/campeonato/vendas";

const id = z.string().trim().min(1).max(60);
const destino = z.enum(["BLACK", "PESSOAL"]);
const entrada = z.discriminatedUnion("op", [
  z.object({ op: z.literal("salvar-config"), dados: zConfigCampeonato }),
  z.object({ op: z.literal("publicar") }),
  z.object({ op: z.literal("arroba"), destino, username: z.string().max(32) }),
  z.object({ op: z.literal("desconectar"), destino }),
  z.object({ op: z.literal("lembrete"), aceita: z.boolean() }),
  z.object({ op: z.literal("inscrever"), dados: zDadosReel }),
  z.object({ op: z.literal("conferir"), reelId: id, motivo: z.string().trim().min(4).max(200).nullable() }),
  z.object({ op: z.literal("reatribuir"), reelId: id, participanteId: id, compartilhado: z.boolean() }),
  z.object({ op: z.literal("medicao"), reelId: id, dados: zMedicaoManual }),
  z.object({ op: z.literal("resultado"), dados: zResultadoBlack }),
  z.object({ op: z.literal("venda"), assinaturaId: id, participanteId: id.optional() }),
  z.object({ op: z.literal("inaplicavel"), itemId: id, motivo: z.string().trim().min(4).max(200) }),
  z.object({ op: z.literal("encerrar") }),
  z.object({ op: z.literal("homologar-checklist") }),
  z.object({ op: z.literal("dica"), tipo: zDica }),
]);

export const POST = rota(async (req: Request) => {
  exigirCampeonatoHabilitado();
  exigirOrigemAutenticacao(req);
  const s = await exigirSessao();
  const b = await corpo(req, entrada, { maxBytes: 12_000, tipoJson: true });
  switch (b.op) {
    case "salvar-config": await salvarCampeonato(s, b.dados); break;
    case "publicar": await publicarCampeonato(s); break;
    case "arroba": await salvarArroba(s, b.destino, b.username); break;
    case "desconectar": await desconectarInstagram(s, b.destino); break;
    case "lembrete": await optarLembreteCampeonato(s, b.aceita); break;
    case "inscrever": await inscreverReel(s, b.dados); break;
    case "conferir": await conferirReel(s, b.reelId, b.motivo); break;
    case "reatribuir": await reatribuirReel(s, b.reelId, b.participanteId, b.compartilhado); break;
    case "medicao": await registrarMedicaoManual(s, b.reelId, b.dados); break;
    case "resultado": await registrarResultadoBlack(s, b.dados); break;
    case "homologar-checklist": await homologarChecklist(s); break;
    case "encerrar": await encerrarCampeonato(s); break;
    case "dica": return NextResponse.json({ ok: true, dica: await gerarDicaCampeonato(s, b.tipo) });
    case "venda": {
      const c = await obterCampeonato();
      exigirAberto(c);
      const acesso = acessoCampeonato(s, c);
      if (!c.publicadoEm) throw new ErroNegocio("Os registros abrem após a publicação.", 409);
      const p = acesso.dono && b.participanteId ? c.participantes.find(i => i.id === b.participanteId) : acesso.participante;
      if (!p) throw proibido();
      await registrarVendaPlanoCampeonato(s, c, p, b.assinaturaId);
      break;
    }
    case "inaplicavel": {
      const c = await obterCampeonato();
      exigirAberto(c);
      const acesso = acessoCampeonato(s, c);
      if (!acesso.dono && !acesso.revisor) throw proibido();
      if (!c.publicadoEm) throw new ErroNegocio("Os registros abrem após a publicação.", 409);
      await registrarTarefaInaplicavel(s, c, await participantesComBarbeiro(db, c), c.donoUsuarioId, c.revisorUsuarioId, b.itemId, b.motivo);
      break;
    }
  }
  return NextResponse.json({ ok: true });
});

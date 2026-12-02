import { dataLocal, instanteLocal, somarDias } from "@/lib/agenda/tempo";
import { db } from "@/lib/db";
import { buscarReelInstagram, coletarInsightsInstagram, coletarViewsDaContaInstagram, instagramCampeonatoConfigurado,
  InstagramCampeonatoErro, renovarTokenInstagram } from "./instagram";
import { CONTA_BLACK, type CampeonatoComEquipe } from "./campanha";
import { corteDoReel, FUSO_CAMPEONATO, INTERVALO_COLETA_MS } from "./placar";

export async function coletarCampeonato(c: CampeonatoComEquipe, agora = new Date()) {
  if (!instagramCampeonatoConfigurado()) return;
  const contas = await db.campeonatoConta.findMany({ where: { campeonatoId: c.id, tokenCifrado: { not: null } } });
  const validas = contas.flatMap(a => a.instagramId && a.tokenCifrado && a.expiraEm && a.expiraEm > agora
    ? [{ ...a, igId: a.instagramId, tokenCifrado: a.tokenCifrado, expiraEm: a.expiraEm }] : []);
  for (const conta of validas) {
    if (+conta.expiraEm - +agora > 7 * 86_400_000 || conta.falha === "renovacao") continue;
    try {
      const novo = await renovarTokenInstagram(conta);
      const atualizado = await db.campeonatoConta.updateMany({ where: { id: conta.id, tokenCifrado: conta.tokenCifrado }, data: { ...novo, falha: null } });
      if (atualizado.count) Object.assign(conta, novo);
    } catch (erro) {
      if (erro instanceof InstagramCampeonatoErro && erro.codigo === "permissao") {
        await db.campeonatoConta.updateMany({ where: { id: conta.id, tokenCifrado: conta.tokenCifrado }, data: { falha: "renovacao" } });
      }
    }
  }
  const reels = await db.campeonatoReel.findMany({ where: { campeonatoId: c.id,
    publicadoEm: { gte: c.inicio, lt: c.fim, gt: new Date(+agora - 7 * 86_400_000), lte: agora }, motivoExclusao: null,
  }, orderBy: { publicadoEm: "asc" } });
  for (const reel of reels) {
    const conta = validas.find(a => a.chave === (reel.compartilhado ? CONTA_BLACK : reel.participanteId));
    if (!conta) continue;
    const corte = corteDoReel(reel.publicadoEm);
    const leituraAtrasada = !reel.ultimaTentativa || +agora - +reel.ultimaTentativa >= INTERVALO_COLETA_MS;
    const noCorte = +corte - +agora <= 10 * 60_000 && (!reel.ultimaTentativa || +corte - +reel.ultimaTentativa > 10 * 60_000);
    if ((!leituraAtrasada && !noCorte) || new Date() >= corte) continue;
    const reservada = await db.campeonatoReel.updateMany({ where: { id: reel.id, ultimaTentativa: reel.ultimaTentativa, motivoExclusao: null }, data: { ultimaTentativa: agora } });
    if (!reservada.count) continue;
    try {
      if (!await db.campeonatoConta.findFirst({ where: { id: conta.id, tokenCifrado: conta.tokenCifrado }, select: { id: true } })) continue;
      const media = reel.instagramMediaId ? null : await buscarReelInstagram(conta, reel.url);
      if (media && (media.publicadoEm < c.inicio || media.publicadoEm >= c.fim)) throw new InstagramCampeonatoErro("midia");
      const mediaId = reel.instagramMediaId ?? media?.id;
      if (!mediaId) throw new InstagramCampeonatoErro("midia");
      const dados = await coletarInsightsInstagram(conta, mediaId);
      const observadoEm = new Date();
      const publicadoEm = media?.publicadoEm ?? reel.publicadoEm;
      if (publicadoEm > observadoEm || observadoEm > corteDoReel(publicadoEm)) continue;
      await db.$transaction(async tx => {
        const atualizado = await tx.campeonatoReel.updateMany({ where: { id: reel.id, ultimaTentativa: agora, motivoExclusao: null },
          data: { instagramMediaId: mediaId, publicadoEm, falha: dados.views === null ? "views" : null } });
        if (!atualizado.count) return;
        await tx.campeonatoMedicao.create({ data: { reelId: reel.id, observadoEm, origem: "META", ...dados } });
      });
    } catch (erro) {
      await db.campeonatoReel.updateMany({ where: { id: reel.id, ultimaTentativa: agora },
        data: { falha: erro instanceof InstagramCampeonatoErro ? erro.codigo : "consulta" } });
    }
  }
  const black = validas.find(a => a.chave === CONTA_BLACK);
  if (black && (!c.viewsBlackEm || +agora - +c.viewsBlackEm >= 86_400_000)) {
    const hoje = dataLocal(agora, FUSO_CAMPEONATO);
    const ate = new Date(instanteLocal(hoje, 0, FUSO_CAMPEONATO));
    const desde = new Date(instanteLocal(somarDias(hoje, -30), 0, FUSO_CAMPEONATO));
    try {
      const viewsBlack = await coletarViewsDaContaInstagram(black, desde, ate);
      if (viewsBlack !== null) await db.campeonato.updateMany({ where: { id: c.id, viewsBlackEm: c.viewsBlackEm }, data: { viewsBlack, viewsBlackEm: agora } });
    } catch {
      // A última leitura válida permanece disponível no painel.
    }
  }
}

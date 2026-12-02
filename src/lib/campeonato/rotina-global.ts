import { dataLocal, diaSemana, instanteLocal, minutosLocal, somarDias } from "@/lib/agenda/tempo";
import { processarConvitesVisita } from "@/lib/avaliacoes/visitas-automacao";
import { EQUIPE } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { urlPainel } from "@/lib/dominios";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { enviarAvisoEquipeCampeonato, provedorWhatsApp } from "@/lib/whatsapp/canal";
import { avisosEquipeCampeonatoLiberados } from "@/lib/whatsapp/piloto";
import { recusouMensagensWhatsApp } from "@/lib/whatsapp/preferencia";
import { participantesComBarbeiro, publicarBoletimSemanal } from "./boletins";
import { CAMPEONATO_ID, habilitado, participantesEmOrdem, type CampeonatoComEquipe } from "./campanha";
import { coletarCampeonato } from "./coleta";
import { corteDoReel, FUSO_CAMPEONATO } from "./placar";

export async function campanhaPublicada(agora: Date) {
  if (!habilitado() || quarentenaRestauracao()) return null;
  return db.campeonato.findFirst({ where: { id: CAMPEONATO_ID, publicadoEm: { lte: agora }, encerradoEm: null, inicio: { lte: agora } },
    include: { participantes: participantesEmOrdem } });
}

async function enviarEquipe(c: CampeonatoComEquipe, chave: string, variavel: string, texto: string, env: string) {
  if (!await avisosEquipeCampeonatoLiberados()) return;
  const provedor = provedorWhatsApp();
  const nome = process.env[env];
  if (provedor === "cloud" && (!nome || !/^[a-z0-9_]{1,128}$/.test(nome))) return;
  const reservados = await db.campeonatoEnvio.findMany({
    where: { campeonatoId: c.id, chave }, select: { id: true, usuarioId: true, estado: true },
  });
  const porUsuario = new Map(reservados.map(r => [r.usuarioId, r]));
  const pendentes = c.participantes.filter(p => {
    const reserva = porUsuario.get(p.usuarioId);
    return p.aceitaLembrete && (!reserva || reserva.estado === "RESERVADO");
  }).map(p => p.usuarioId);
  if (!pendentes.length) return;
  const destinatarios = await db.usuario.findMany({ where: { id: { in: pendentes },
    ativo: true, papel: { in: EQUIPE }, telefoneVerificadoEm: { not: null },
  }, select: { id: true, telefone: true } });
  for (const u of destinatarios) {
    if (await recusouMensagensWhatsApp(db, u.telefone)) continue;
    let reservaId = porUsuario.get(u.id)?.id;
    if (!reservaId) {
      const [nova] = await db.campeonatoEnvio.createManyAndReturn({
        data: { campeonatoId: c.id, chave, usuarioId: u.id, estado: "RESERVADO" },
        skipDuplicates: true, select: { id: true },
      });
      reservaId = nova?.id;
    }
    if (!reservaId) continue;
    try {
      await enviarAvisoEquipeCampeonato(reservaId, u.telefone, texto, nome ? { nome, parametros: [variavel] } : undefined);
    } catch {
      // O transporte só finaliza a reserva que consumiu.
    }
  }
}

export async function rodarCampeonato(agora = new Date()) {
  const c = await campanhaPublicada(agora);
  if (!c || agora > corteDoReel(c.fim)) return;
  const data = dataLocal(agora, FUSO_CAMPEONATO);
  const minutos = minutosLocal(agora, FUSO_CAMPEONATO);
  const segunda = diaSemana(data) === 1;
  const ultimaSegunda = somarDias(data, -((diaSemana(data) + 6) % 7));
  const corteBoletim = new Date(instanteLocal(ultimaSegunda, 0, FUSO_CAMPEONATO));
  const aPartirDoHorario = minutos >= c.lembreteMinuto;
  const noHorario = aPartirDoHorario && minutos < c.lembreteMinuto + 60;
  const corteValido = corteBoletim > c.inicio && corteBoletim <= c.fim;
  if (corteValido && (!segunda || aPartirDoHorario)) await publicarBoletimSemanal(corteBoletim);
  const link = `${urlPainel()}/campeonato`;
  if (corteValido && aPartirDoHorario) {
    await enviarEquipe(c, `boletim:${ultimaSegunda}`, link, `Time, saiu o placar semanal do Campeonato Black. Confere no BarberOS: ${link}`, "WHATSAPP_TEMPLATE_CAMPEONATO_BOLETIM");
  }
  if (!(segunda && corteValido) && agora < c.fim && noHorario) {
    await enviarEquipe(c, `lembrete:${data}`, link,
      `Fala, time! Alinhem com a dupla o próximo Reel e registrem o link quando ele sair. O regulamento e o placar semanal estão no BarberOS: ${link}`, "WHATSAPP_TEMPLATE_CAMPEONATO_LEMBRETE");
  }
  await Promise.allSettled([
    coletarCampeonato(c, agora),
    ...(process.env.CAMPEONATO_WHATSAPP_AVALIACOES_HABILITADO === "true" && agora < c.fim ? [participantesComBarbeiro(db, c).then(pessoas =>
      processarConvitesVisita({ ...c, barbeiroIds: pessoas.flatMap(p => p.barbeiroId ? [p.barbeiroId] : []) }, {}, agora))] : []),
  ]).then(resultados => {
    for (const r of resultados) if (r.status === "rejected") console.error("[campeonato] Uma etapa da rotina falhou.");
  });
}

let iniciado = false;
export function iniciarRotinaCampeonato() {
  if (!habilitado() || quarentenaRestauracao() || iniciado) return;
  iniciado = true;
  let rodando = false;
  const tick = async () => {
    if (rodando) return;
    rodando = true;
    try { await rodarCampeonato(); } catch { console.error("[campeonato] A rotina não pôde concluir."); }
    finally { rodando = false; }
  };
  setTimeout(() => { void tick(); }, 10_000).unref();
  setInterval(() => { void tick(); }, 5 * 60_000).unref();
}

import type { EstadoConversa, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { auditar } from "@/lib/auditoria";
import { EQUIPE } from "@/lib/auth/sessao";
import { CAMPEONATO_ID, habilitado } from "@/lib/campeonato/campanha";
import { ErroNegocio, proibido } from "@/lib/erros";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { telefoneCanonico } from "./webhook";
import { normalizarTelefone } from "@/lib/telefone";
import { atendimentoAposPiloto, campanhasManuaisAposPiloto, recursoPiloto, permitePiloto } from "./piloto-regras";
import { recusouMensagensWhatsApp } from "./preferencia";
import { envioTesteEquipe, testeEquipeAtivo } from "./teste-equipe";
export async function estadoPiloto() {
  return recursoPiloto() ? db.pilotoEntrevistaWhatsApp.findUnique({ where: { id: 1 } }) : null;
}

function avisosEquipeHabilitados() {
  return habilitado() && process.env.CAMPEONATO_WHATSAPP_HABILITADO === "true" &&
    process.env.WHATSAPP_ENVIOS_BLOQUEADOS !== "true" && !testeEquipeAtivo() && !quarentenaRestauracao();
}

async function pilotoPermiteAvisosEquipe(tx: Pick<Prisma.TransactionClient, "pilotoEntrevistaWhatsApp">) {
  if (!recursoPiloto()) return true;
  const piloto = await tx.pilotoEntrevistaWhatsApp.findUnique({ where: { id: 1 }, select: { ativo: true } });
  return piloto?.ativo === false;
}

export async function avisosEquipeCampeonatoLiberados() {
  return avisosEquipeHabilitados() && await pilotoPermiteAvisosEquipe(db);
}

async function envioEquipeCampeonato(tx: Prisma.TransactionClient, para: string, reserva?: string) {
  if (!reserva || !avisosEquipeHabilitados() || !await pilotoPermiteAvisosEquipe(tx)) return false;
  const telefone = normalizarTelefone(para);
  if (!telefone) return false;
  const usuario = await tx.usuario.findFirst({
    where: { telefone, ativo: true, papel: { in: EQUIPE }, telefoneVerificadoEm: { not: null } }, select: { id: true },
  });
  if (!usuario || await recusouMensagensWhatsApp(tx, telefone)) return false;
  const envio = await tx.campeonatoEnvio.updateMany({
    where: {
      id: reserva, usuarioId: usuario.id, estado: "RESERVADO", campeonatoId: CAMPEONATO_ID,
      OR: [{ chave: { startsWith: "lembrete:" } }, { chave: { startsWith: "boletim:" } }],
      campeonato: { publicadoEm: { lte: new Date() }, encerradoEm: null,
        participantes: { some: { usuarioId: usuario.id, aceitaLembrete: true } } },
    },
    data: { estado: "ENVIANDO" },
  });
  return envio.count === 1;
}

export async function reservarEnvioPiloto(para: string, origem: string, reservaCampeonato?: string) {
  if (testeEquipeAtivo()) {
    if (await envioTesteEquipe(para, origem)) return;
    throw new ErroNegocio("Teste de atendimento restrito à equipe.", 403);
  }
  if (!recursoPiloto() && origem !== "CAMPEONATO") {
    if (origem === "ENTREVISTA_PILOTO") throw new ErroNegocio("Piloto indisponível.", 403);
    return;
  }
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('whatsapp-piloto',0))`;
    if (origem === "CAMPEONATO") {
      if (await envioEquipeCampeonato(tx, para, reservaCampeonato)) return;
      throw new ErroNegocio("Aviso do campeonato indisponível para este destinatário.", 403);
    }
    const p = await tx.pilotoEntrevistaWhatsApp.findUnique({ where: { id: 1 } });
    if (!p) throw new ErroNegocio("Modo piloto: nenhum destinatário autorizado.", 403);
    if (["ATENDIMENTO", "PAGAMENTO_CONFIRMADO"].includes(origem) && atendimentoAposPiloto(p)) return;
    if (origem === "CONVITE_APP" && atendimentoAposPiloto(p)) {
      const telefone = telefoneCanonico(para);
      const jornada = await tx.jornadaConviteApp.findFirst({ where: { parouEm: null,
        conversa: { telefone, estado: "BOT", recusaAutomaticas: false, cliente: { telefone, aceitaMensagens: true, excluidoEm: null } } },
        select: { clienteId: true, conversa: { select: { clienteId: true } } } });
      if (jornada && jornada.clienteId === jornada.conversa.clienteId) return;
    }
    if (origem === "CAMPANHA" && campanhasManuaisAposPiloto(p)) return;
    if (!p.ativo || !permitePiloto(p, para, origem)) throw new ErroNegocio("Envio bloqueado pelo piloto restrito de entrevistas.", 403);
    await tx.pilotoEntrevistaWhatsApp.update({ where: { id: 1 }, data: { enviados: { increment: 1 } } });
    await auditar(tx, p.usuarioId, "recrutamento.piloto.tentativa", "PilotoEntrevistaWhatsApp", "1", { tentativa: p.enviados + 1 });
  }, { maxWait: 10000, timeout: 15000 });
}
export async function configurarPiloto(usuarioId: string, versao: number, telefone: string | null, minutos = 30) {
  if (!recursoPiloto()) throw new ErroNegocio("Piloto indisponível nesta instalação.", 503);
  return db.$transaction(async tx => {
    if (!await tx.usuario.findFirst({ where: { id: usuarioId, papel: "DONO", ativo: true }, select: { id: true } })) throw proibido();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('whatsapp-piloto',0))`;
    const atual = await tx.pilotoEntrevistaWhatsApp.findUnique({ where: { id: 1 } });
    if ((atual?.versao ?? 0) !== versao) throw new ErroNegocio("Piloto alterado. Atualize a tela.", 409);
    if (telefone !== null) {
      if (atual?.ativo) throw new ErroNegocio("Encerre o piloto atual antes de iniciar outro.", 409);
      if (!Number.isInteger(minutos) || minutos < 1 || minutos > 60) throw new ErroNegocio("Use de 1 a 60 minutos.", 400);
      const numero = normalizarTelefone(telefone); if (!numero) throw new ErroNegocio("Telefone inválido.", 400);
      if (!await tx.configuracao.findUnique({where:{id:1}})) throw new ErroNegocio("Configuração da barbearia ausente.", 409);
      await tx.configuracao.update({ where: { id: 1 }, data: { botAtivo: false } });
      const conversa = await tx.conversa.upsert({ where: { telefone: numero }, create: { telefone: numero, estado: "BOT" }, update: {} });
      const estadoAnterior = conversa.estado;
      await tx.conversa.update({where:{id:conversa.id},data:{estado:"BOT"}});
      const dados = { ativo: true, telefone: numero, expiraEm: new Date(Date.now() + minutos * 60000), usuarioId, conversaId: conversa.id, estadoAnterior, conviteChave: null, enviados: 0, versao: versao + 1 };
      const p = await tx.pilotoEntrevistaWhatsApp.upsert({ where: { id: 1 }, create: { id: 1, ...dados }, update: dados });
      await auditar(tx, usuarioId, "recrutamento.piloto.iniciar", "PilotoEntrevistaWhatsApp", "1", { finalTelefone: numero.slice(-4), minutos, botGeralPausado: true });
      return p;
    }
    if (atual?.conversaId && atual.estadoAnterior) await tx.conversa.updateMany({where:{id:atual.conversaId,telefone:atual.telefone??"",estado:"BOT"},data:{estado:atual.estadoAnterior as EstadoConversa}});
    if (atual) await tx.pilotoEntrevistaWhatsApp.update({ where: { id: 1 }, data: { ativo: false, versao: { increment: 1 } } });
    await auditar(tx, usuarioId, "recrutamento.piloto.encerrar", "PilotoEntrevistaWhatsApp", "1", {});
    return tx.pilotoEntrevistaWhatsApp.findUnique({ where: { id: 1 } });
  });
}
export async function reservarConvitePiloto(chave: string, versao: number) {
 return db.$transaction(async tx=>{
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('whatsapp-piloto',0))`;
  const p=await tx.pilotoEntrevistaWhatsApp.findUnique({where:{id:1}});
  if(!p?.ativo || p.versao!==versao || !p.expiraEm || +p.expiraEm<=Date.now()) throw new ErroNegocio("Piloto expirado ou alterado.",409);
  if(p.conviteChave===chave)return false;
  await tx.pilotoEntrevistaWhatsApp.update({where:{id:1},data:{conviteChave:chave}});
  await auditar(tx,p.usuarioId,"recrutamento.piloto.reservar_convite","PilotoEntrevistaWhatsApp","1",{conviteChave:chave});return true;
 });
}

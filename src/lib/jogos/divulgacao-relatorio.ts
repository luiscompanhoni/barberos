import { db } from "@/lib/db";
import { divulgacaoAtiva } from "./divulgacao-config";
import { etapaDaDivulgacao, LINKS_ROLETA, type OrigemDivulgacao } from "./divulgacao-regras";

function creditosUsados(idsCredito: string[]) {
  if (!idsCredito.length) return Promise.resolve([]);
  return db.beneficio.findMany({
    where: { status: "USADO", usadoEm: { not: null }, comandaId: { not: null },
      OR: [{ id: { in: idsCredito } }, { origemBeneficioId: { in: idsCredito } }] },
    select: { clienteId: true },
  });
}

export async function relatorioDivulgacao(origem: OrigemDivulgacao, pagina: number) {
  const onde = { origem, cliente: { excluidoEm: null } };
  const reservado = { jornadaRoleta: { agendouEm: { not: null } } };
  const presente = { jornadaRoleta: { compareceuEm: { not: null } } };
  const [visitas, participantes, giros, girosExtra, ganhos, reservas, presencas, novos, premios, recentes] = await Promise.all([
    db.visitaDivulgacaoRoleta.count({ where: { origem } }),
    db.divulgacaoRoleta.count({ where: onde }),
    db.divulgacaoRoleta.count({ where: { ...onde, jogadaId: { not: null } } }),
    db.divulgacaoRoleta.count({ where: { ...onde, jogadaBonusId: { not: null } } }),
    db.divulgacaoRoleta.count({ where: { ...onde, OR: [{ jogada: { vitoria: true } }, { jogadaBonus: { vitoria: true } }] } }),
    db.divulgacaoRoleta.count({ where: { ...onde, OR: [{ jogada: reservado }, { jogadaBonus: reservado }] } }),
    db.divulgacaoRoleta.count({ where: { ...onde, OR: [{ jogada: presente }, { jogadaBonus: presente }] } }),
    db.$queryRaw<Array<{ n: number }>>`
      SELECT COUNT(*)::int as n FROM divulgacao_roleta d
      JOIN clientes c ON c.id = d."clienteId"
      WHERE d.origem = ${origem} AND c."excluidoEm" IS NULL
        AND EXISTS (SELECT 1 FROM jornadas_roleta j WHERE j."jogadaId" IN (d."jogadaId", d."jogadaBonusId")
          AND j."compareceuEm" IS NOT NULL)
        AND NOT EXISTS (
          SELECT 1 FROM agendamentos a WHERE a."clienteId" = c.id AND a.status = 'CONCLUIDO'
            AND a."adicionalDeId" IS NULL AND a.inicio < d."identificouEm"
        )`,
    db.premioGanho.findMany({
      where: { jogada: { OR: [{ divulgacaoRoleta: onde }, { bonusDaDivulgacao: onde }] }, status: "UTILIZADO" },
      select: { clienteId: true, tipo: true, beneficioId: true },
    }),
    db.divulgacaoRoleta.findMany({
      where: onde, orderBy: [{ identificouEm: "desc" }, { clienteId: "asc" }], skip: (pagina - 1) * 50, take: 50,
      select: { identificouEm: true, agendaAbertaEm: true, permiteAjuda: true, clienteId: true,
        cliente: { select: { nome: true, aceitaMensagens: true, conversa: { select: { id: true, estado: true, recusaAutomaticas: true } } } },
        jogada: { select: { vitoria: true, jornadaRoleta: { select: {
          nudgeTentadoEm: true, nudgeEnviadoEm: true, respondeuEm: true, agendamento: { select: { status: true } },
        } } } },
        jogadaBonus: { select: { vitoria: true, jornadaRoleta: { select: {
          nudgeTentadoEm: true, nudgeEnviadoEm: true, respondeuEm: true, agendamento: { select: { status: true } },
        } } } },
      },
    }),
  ]);
  const idsCredito = premios.flatMap(p => p.beneficioId ? [p.beneficioId] : []);
  const creditos = await creditosUsados(idsCredito);
  const resgataram = new Set([
    ...premios.filter(p => p.tipo !== "CREDITO").map(p => p.clienteId), ...creditos.map(p => p.clienteId),
  ]);
  return {
    nome: LINKS_ROLETA[origem].nome, visitas, participantes, giros: giros + girosExtra, ganhos, reservas, presencas,
    novos: novos[0]?.n ?? 0, resgates: resgataram.size,
    linhas: recentes.map(({ identificouEm, agendaAbertaEm, clienteId, permiteAjuda, cliente, jogada, jogadaBonus }) => {
      const jornadas = [jogadaBonus?.jornadaRoleta, jogada?.jornadaRoleta];
      const status = jornadas.find(j => j?.agendamento)?.agendamento?.status ?? null;
      return { clienteId, identificouEm, nome: cliente.nome, conversaId: cliente.conversa?.id,
        ajuda: permiteAjuda && cliente.aceitaMensagens && cliente.conversa?.estado !== "HUMANO" && !cliente.conversa?.recusaAutomaticas,
        falhaNoEnvio: jornadas.some(j => j?.nudgeTentadoEm && !j.nudgeEnviadoEm), contatou: jornadas.some(j => j?.nudgeEnviadoEm),
        respondeu: jornadas.some(j => j?.respondeuEm),
        etapa: etapaDaDivulgacao({ jogou: Boolean(jogada ?? jogadaBonus), ganhou: Boolean(jogada?.vitoria || jogadaBonus?.vitoria),
          abriuAgenda: Boolean(agendaAbertaEm), status, resgatou: resgataram.has(clienteId) }),
      };
    }),
  };
}

/** Acrescentado só quando o cliente pergunta pela roleta no atendimento. */
export async function contextoLeonelDivulgacao(clienteId: string | null, texto: string) {
  if (!clienteId || !divulgacaoAtiva()) return "";
  const registro = await db.divulgacaoRoleta.findUnique({ where: { clienteId }, select: {
    agendaAbertaEm: true, jogada: { select: {
      vitoria: true, jornadaRoleta: { select: { respondeuEm: true, agendamento: { select: { status: true } } } },
      premios: { where: { status: "UTILIZADO" }, select: { tipo: true, beneficioId: true } },
    } },
    jogadaBonus: { select: {
      vitoria: true, jornadaRoleta: { select: { respondeuEm: true, agendamento: { select: { status: true } } } },
      premios: { where: { status: "UTILIZADO" }, select: { tipo: true, beneficioId: true } },
    } },
  } });
  if (!registro) return "";
  const giros = [registro.jogadaBonus, registro.jogada];
  const retomada = giros.some(giro => {
    const respondeuEm = giro?.jornadaRoleta?.respondeuEm;
    return respondeuEm && Date.now() - +respondeuEm < 24 * 3_600_000;
  });
  if (!retomada && !/\b(?:roleta|pr[eê]mio|giro|resgat\w*)\b/i.test(texto)) return "";
  const premios = giros.flatMap(giro => giro?.premios ?? []);
  const resgatou = premios.some(p => p.tipo !== "CREDITO") ||
    (await creditosUsados(premios.flatMap(p => p.beneficioId ? [p.beneficioId] : []))).length > 0;
  const status = giros.find(g => g?.jornadaRoleta?.agendamento)?.jornadaRoleta?.agendamento?.status ?? null;
  const etapa = etapaDaDivulgacao({ jogou: giros.some(Boolean), ganhou: giros.some(g => g?.vitoria),
    abriuAgenda: Boolean(registro.agendaAbertaEm), status, resgatou });
  return `
Roleta de divulgação. Última etapa observada: ${etapa}. O prêmio é usado junto de um corte ou outro atendimento. Consulte meus_presentes antes de falar de prêmio, validade ou resgate. Se o cliente quiser marcar pelo WhatsApp, consulte horários, combine o serviço e confirme o uso do prêmio na mesma proposta de horário. Depois da confirmação use agendar com usar_premio_roleta=true. Preserve outros assuntos, não prometa prazo ou valor fora dos dados da ferramenta e não peça o código do WhatsApp.`;
}

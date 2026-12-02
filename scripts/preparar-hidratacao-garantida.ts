import { auditar } from "@/lib/auditoria";
import { db } from "@/lib/db";
import { CAMPANHAS_HIDRATACAO, JOGO_HIDRATACAO, PREMIO_HIDRATACAO, SERVICO_HIDRATACAO_BLACK } from "@/lib/jogos/hidratacao-campanha";

async function main() {
  const servico = await db.servico.findUnique({ where: { id: SERVICO_HIDRATACAO_BLACK },
    select: { ativo: true, nome: true, custoCentavos: true, barbeiros: { where: { barbeiro: { ativo: true } }, select: { barbeiroId: true } } },
  });
  if (!servico?.ativo || servico.nome !== "Hidratação" || !servico.barbeiros.length) throw new Error("Confira o serviço e os profissionais da hidratação.");
  if (process.env.BARBEROS_HIDRATACAO_PREPARAR !== "true") {
    console.log("Serviço de hidratação conferido. O modo de consulta não gravou alterações.");
    return;
  }

  const donoId = process.env.BARBEROS_HIDRATACAO_DONO_ID;
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${JOGO_HIDRATACAO}))`;
    const dono = donoId ? await tx.usuario.findUnique({ where: { id: donoId, ativo: true, papel: "DONO" }, select: { id: true } }) : null;
    if (!dono) throw new Error("Informe o dono que autorizou o preparo das campanhas.");
    const criadas = await tx.jogo.createMany({ data: [{ id: JOGO_HIDRATACAO, tipo: "ROLETA", ativo: true,
      nome: "Hidratação garantida · retorno à Black", validadeDias: 30, bonusAssinantePct: 0,
      descricao: "Campanha sem sorteio. Uma hidratação de presente ao agendar um corte pelo app.",
    }], skipDuplicates: true });
    if (!criadas.count) {
      const existentes = await tx.campanha.count({ where: { id: { in: Object.values(CAMPANHAS_HIDRATACAO) }, jogoId: JOGO_HIDRATACAO } });
      if (existentes !== 2) throw new Error("Configuração incompleta. Confira o cadastro antes de seguir.");
      return;
    }
    await tx.jogoPremio.create({ data: {
      id: PREMIO_HIDRATACAO, jogoId: JOGO_HIDRATACAO, rotulo: "Hidratação de presente ao agendar um corte",
      tipo: "SERVICO", servicoId: SERVICO_HIDRATACAO_BLACK, chanceBps: 10000, custoCentavos: servico.custoCentavos ?? 0,
      cor: "#f0bb59", icone: "pomada", valorCentavos: 0,
    } });
    await tx.campanha.createMany({ data: Object.entries(CAMPANHAS_HIDRATACAO).map(([segmento, id]) => ({
      id, segmentos: [segmento], nome: segmento === "frio" ? "Hidratação de presente · frio" : "Hidratação de presente · muito frio",
      mensagem: "Agendando um corte pelo app da Black, tu ganha uma hidratação de presente. {link}",
      limiteDiario: 10, taxaRespostaBps: 2000, jogoId: JOGO_HIDRATACAO, status: "PAUSADA", criadoPorId: dono.id,
    })) });
    await auditar(tx, dono.id, "preparar_hidratacao_garantida", "campanha", JOGO_HIDRATACAO, { segmentos: Object.keys(CAMPANHAS_HIDRATACAO) });
  });
  console.log("Benefício configurado. As duas campanhas ficaram pausadas.");
}

void main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : "Falha ao preparar a hidratação.");
  process.exitCode = 1;
}).finally(() => db.$disconnect());

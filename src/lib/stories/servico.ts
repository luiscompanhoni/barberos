import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { RotaStories } from "./rotas";

export const PRAZO_STORIES_SEGUNDOS = 30 * 24 * 60 * 60;
export const RECUSA_STORIES = "recusado";
const LIMITE_ROTAS = 40;
const LIMITE_CLIENTES = 100;
const corteStories = (agora: Date) => new Date(+agora - PRAZO_STORIES_SEGUNDOS * 1000);

type Passo = { rota: RotaStories; em: string };
type Jornada = Pick<Prisma.StoriesVisitaGetPayload<object>, "id" | "clienteId" | "rotas" | "instalouEm">;

/** A abertura registra somente um identificador aleatório. Repetir a chamada não soma uma abertura. */
export async function registrarAberturaStories(visita: string, agora = new Date()) {
  await db.storiesVisita.createMany({ data: { id: visita, criadoEm: agora }, skipDuplicates: true });
}

/** A escolha de acompanhar também confirma a abertura se o primeiro POST ainda não chegou. */
export async function aceitarStories(visita: string, agora = new Date()) {
  const [linha] = await db.$queryRaw<{ criadoEm: Date }[]>`
    INSERT INTO stories_visitas (id, "criadoEm", "consentiuEm")
    VALUES (CAST(${visita} AS uuid), ${agora}, ${agora})
    ON CONFLICT (id) DO UPDATE
      SET "consentiuEm" = COALESCE(stories_visitas."consentiuEm", EXCLUDED."consentiuEm")
      WHERE stories_visitas."criadoEm" > ${corteStories(agora)}
    RETURNING "criadoEm"
  `;
  return linha ? Math.min(PRAZO_STORIES_SEGUNDOS, Math.floor((+linha.criadoEm - +corteStories(agora)) / 1000)) : 0;
}

/** Remove o percurso e o vínculo de quem desistiu, preservando só a contagem de entrada. */
export async function pararStories(visita: string | null, clienteId: string | null) {
  if (!clienteId && !visita) return;
  await db.storiesVisita.updateMany({
    where: { OR: [
      ...(clienteId ? [{ clienteId }] : []),
      ...(visita ? [{ id: visita, clienteId: null }] : []),
    ] },
    data: { clienteId: null, consentiuEm: null, instalouEm: null, ultimaVisitaEm: null, rotas: [] },
  });
}

export async function registrarRotaStories(input: { visita: string | null; clienteId: string | null; rota: RotaStories; standalone: boolean }, agora = new Date()) {
  const { visita, clienteId, rota, standalone } = input;
  if (!clienteId && (!visita || rota !== "login")) return false;

  return db.$transaction(async tx => {
    if (clienteId) {
      // A exclusão lógica não pode ocorrer entre a conferência e o vínculo.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cliente-ciclo:${clienteId}`}))`;
      const [cliente] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM clientes WHERE id = ${clienteId} AND "excluidoEm" IS NULL FOR SHARE
      `;
      if (!cliente) return false;
    }
    // A linha preferida vem do cookie de consentimento. Sem ela, o app instalado pode
    // reencontrar pelo cliente somente uma jornada já vinculada antes em outro navegador.
    const preferida = Prisma.sql`id = CAST(${visita} AS uuid)`;
    const vinculavel = Prisma.sql`(${preferida} AND ("clienteId" IS NULL OR "clienteId" = ${clienteId}))`;
    const [jornada] = await tx.$queryRaw<Jornada[]>`
      SELECT id, "clienteId", rotas, "instalouEm" FROM stories_visitas
      WHERE "consentiuEm" IS NOT NULL AND "criadoEm" > ${corteStories(agora)}
        AND ${clienteId ? Prisma.sql`(${vinculavel} OR "clienteId" = ${clienteId})` : vinculavel}
      ORDER BY (${preferida}) DESC NULLS LAST, "criadoEm" DESC, id DESC
      LIMIT 1 FOR UPDATE
    `;
    if (!jornada) return false;

    const passos = jornada.rotas as Passo[];
    const passou = passos.at(-1)?.rota !== rota;
    const vincular = Boolean(clienteId && !jornada.clienteId);
    const confirmarApp = Boolean(clienteId && standalone && rota !== "login" && !jornada.instalouEm);
    if (passou || vincular || confirmarApp) {
      await tx.storiesVisita.update({
        where: { id: jornada.id },
        data: {
          ultimaVisitaEm: agora,
          ...(vincular ? { clienteId } : {}),
          ...(passou ? { rotas: [...passos.slice(-(LIMITE_ROTAS - 1)), { rota, em: agora.toISOString() }] } : {}),
          ...(confirmarApp ? { instalouEm: agora } : {}),
        },
      });
    }
    return true;
  });
}

export function limparStoriesExpirados(agora = new Date()) {
  return db.storiesVisita.deleteMany({ where: { OR: [
    { criadoEm: { lte: corteStories(agora) } },
    { cliente: { is: { excluidoEm: { not: null } } } },
  ] } });
}

type Totais = { aberturas: number; navegadoresAcompanhados: number; contasConfirmadas: number; appInstaladoConfirmado: number };
type Conta = { clienteId: string; nome: string; telefoneFinal: string; instalouEm: Date | null; ultimaVisitaEm: Date | null; rotas: Passo[] };

export async function relatorioStories(agora = new Date()) {
  const base = Prisma.sql`SELECT v.* FROM stories_visitas v LEFT JOIN clientes c ON c.id = v."clienteId"
    WHERE v."criadoEm" > ${corteStories(agora)} AND c."excluidoEm" IS NULL`;

  const [[totais], etapas, contas] = await db.$transaction([
    db.$queryRaw<Totais[]>`
      SELECT count(*)::int AS aberturas,
        (count(*) FILTER (WHERE "consentiuEm" IS NOT NULL))::int AS "navegadoresAcompanhados",
        count(DISTINCT "clienteId")::int AS "contasConfirmadas",
        (count(DISTINCT "clienteId") FILTER (WHERE "instalouEm" IS NOT NULL))::int AS "appInstaladoConfirmado"
      FROM (${base}) v
    `,
    db.$queryRaw<{ rota: RotaStories; visitas: number }[]>`
      SELECT p.passo->>'rota' AS rota, count(DISTINCT v.id)::int AS visitas
      FROM (${base}) v CROSS JOIN LATERAL jsonb_array_elements(v.rotas) AS p(passo)
      GROUP BY 1 ORDER BY 2 DESC, 1
    `,
    db.$queryRaw<Conta[]>`
      WITH ativas AS (${base}), principais AS (
        SELECT "clienteId", min("instalouEm") AS "instalouEm", max("ultimaVisitaEm") AS "ultimaVisitaEm"
        FROM ativas WHERE "clienteId" IS NOT NULL GROUP BY "clienteId"
        ORDER BY "ultimaVisitaEm" DESC NULLS LAST, "clienteId" LIMIT ${LIMITE_CLIENTES}
      )
      SELECT p.*, c.nome, right(regexp_replace(c.telefone, '[^0-9]', '', 'g'), 4) AS "telefoneFinal",
        COALESCE(j.rotas, '[]'::jsonb) AS rotas
      FROM principais p JOIN clientes c ON c.id = p."clienteId"
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(r.passo ORDER BY r.passo->>'em', r.id, r.indice) AS rotas FROM (
          SELECT s.passo, v.id, s.indice FROM ativas v
          CROSS JOIN LATERAL jsonb_array_elements(v.rotas) WITH ORDINALITY AS s(passo, indice)
          WHERE v."clienteId" = p."clienteId"
          ORDER BY s.passo->>'em' DESC, v.id DESC, s.indice DESC LIMIT ${LIMITE_ROTAS}
        ) r
      ) j ON true
      ORDER BY p."ultimaVisitaEm" DESC NULLS LAST, p."clienteId"
    `,
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  return {
    ...totais, etapas, limiteClientes: LIMITE_CLIENTES,
    clientes: contas.map(conta => ({
      ...conta,
      ultimaRota: conta.rotas.at(-1)?.rota ?? null,
      rotas: conta.rotas.map(({ rota, em }) => ({ rota, em: new Date(em) })),
    })),
  };
}

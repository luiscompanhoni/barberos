import type { Prisma } from "@prisma/client";

/** Encerra os direitos automáticos anteriores ao primeiro cadastro no app. */
export async function encerrarFichasAnteriores(
  tx: Prisma.TransactionClient, clienteId: string, cadastroEm: Date, inicioEm: Date,
) {
  // Uma ficha sincronizada hoje pode representar uma visita, indicação ou cobrança antiga.
  // A referência gravada pelo motor é o ID do evento seguido de ":" e do número da ficha.
  return tx.$executeRaw`
    WITH eventos_anteriores (origem, evento) AS (
      SELECT 'ATENDIMENTO', a.id FROM agendamentos a
        WHERE a."clienteId" = ${clienteId} AND a.inicio < ${cadastroEm}
      UNION ALL
      SELECT 'INDICACAO', i.id FROM indicacoes i
        WHERE i."indicadorId" = ${clienteId} AND i."convertidaEm" < ${cadastroEm}
      UNION ALL
      SELECT 'ASSINATURA', c.id FROM cobrancas c JOIN assinaturas s ON s.id = c."assinaturaId"
        WHERE s."clienteId" = ${clienteId} AND c."pagaEm" < ${cadastroEm}
    )
    UPDATE jogo_fichas AS f SET "expiraEm" = ${inicioEm}
    WHERE f."clienteId" = ${clienteId} AND f."jogadaId" IS NULL
      AND (f."expiraEm" IS NULL OR f."expiraEm" > ${inicioEm})
      AND f.origem IN ('ATENDIMENTO', 'INDICACAO', 'ASSINATURA', 'ANIVERSARIO', 'GRATIS')
      AND (
        f."criadoEm" < ${cadastroEm}
        OR (f.origem = 'GRATIS' AND f."criadoEm" <= ${inicioEm})
        OR EXISTS (
          SELECT 1 FROM eventos_anteriores e
          WHERE e.origem = f.origem::text AND e.evento = substring(f.referencia FROM '^(.*):[0-9]+$')
        )
        OR (f.origem = 'ANIVERSARIO' AND EXISTS (
          SELECT 1 FROM clientes c CROSS JOIN configuracao cfg
          WHERE c.id = f."clienteId" AND cfg.id = 1
            -- A referência guarda o ano. Somar anos também ajusta 29/02 para 28/02 em ano comum.
            AND (c."dataNascimento" + make_interval(years =>
              substring(f.referencia FROM '^([0-9]{4}):[0-9]+$')::int - extract(year FROM c."dataNascimento")::int
            ))::date < (${cadastroEm}::timestamptz AT TIME ZONE cfg.fuso)::date
        ))
      )
  `;
}

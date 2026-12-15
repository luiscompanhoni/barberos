-- A última liberação na auditoria imutável é o marco individual de faltas.
-- Índice parcial mantido em SQL (Prisma 6).
CREATE INDEX "auditoria_liberacao_faltas_cliente_idx"
ON "auditoria" ("entidadeId", "criadoEm" DESC)
WHERE "entidade" = 'cliente' AND "acao" = 'liberar_acesso_total';

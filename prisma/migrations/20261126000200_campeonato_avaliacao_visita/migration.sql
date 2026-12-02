BEGIN;

ALTER TABLE "convites_avaliacao" ADD COLUMN "campeonatoId" TEXT;
ALTER TABLE "avaliacoes_clientes" ADD COLUMN "lotePublicacao" INTEGER;

CREATE UNIQUE INDEX "convites_avaliacao_primeira_visita_cliente_key"
ON "convites_avaliacao"("clienteId") WHERE "campeonatoId" IS NULL;

CREATE INDEX "convites_avaliacao_clienteId_idx" ON "convites_avaliacao"("clienteId");
CREATE INDEX "convites_avaliacao_campeonatoId_expiraEm_idx"
ON "convites_avaliacao"("campeonatoId", "expiraEm");

ALTER TABLE "convites_avaliacao" ADD CONSTRAINT "convites_avaliacao_jogo_somente_primeira_visita"
CHECK ("campeonatoId" IS NULL OR "jogoId" IS NULL);

DROP INDEX "convites_avaliacao_clienteId_key";

COMMIT;

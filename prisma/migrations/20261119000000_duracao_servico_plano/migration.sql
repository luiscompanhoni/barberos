ALTER TABLE "barbeiro_servicos"
  ADD COLUMN "duracaoPlanoMin" INTEGER
  CHECK ("duracaoPlanoMin" BETWEEN 5 AND 480);

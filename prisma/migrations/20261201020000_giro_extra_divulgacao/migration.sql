BEGIN;

ALTER TABLE "divulgacao_roleta" ADD COLUMN "jogadaBonusId" TEXT;

CREATE UNIQUE INDEX "divulgacao_roleta_jogadaBonusId_key" ON "divulgacao_roleta"("jogadaBonusId");

ALTER TABLE "divulgacao_roleta" ADD CONSTRAINT "divulgacao_roleta_jogadaBonusId_fkey"
    FOREIGN KEY ("jogadaBonusId") REFERENCES "jogadas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;

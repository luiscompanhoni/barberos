ALTER TABLE "beneficios" ADD COLUMN "soAtendimento" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "visitas_divulgacao_roleta" (
    "origem" TEXT NOT NULL,
    "visitante" UUID NOT NULL,
    "abriuEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "visitas_divulgacao_roleta_pkey" PRIMARY KEY ("origem", "visitante")
);

CREATE TABLE "divulgacao_roleta" (
    "clienteId" TEXT NOT NULL,
    "origem" TEXT NOT NULL,
    "identificouEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "permiteAjuda" BOOLEAN NOT NULL DEFAULT false,
    "agendaAbertaEm" TIMESTAMPTZ(3),
    "jogadaId" TEXT,
    CONSTRAINT "divulgacao_roleta_pkey" PRIMARY KEY ("clienteId"),
    CONSTRAINT "divulgacao_roleta_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "divulgacao_roleta_jogadaId_fkey" FOREIGN KEY ("jogadaId") REFERENCES "jogadas"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "divulgacao_roleta_jogadaId_key" ON "divulgacao_roleta"("jogadaId");
CREATE INDEX "divulgacao_roleta_origem_identificouEm_idx" ON "divulgacao_roleta"("origem", "identificouEm");

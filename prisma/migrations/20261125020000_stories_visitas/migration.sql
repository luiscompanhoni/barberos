CREATE TABLE "stories_visitas" (
    "id" UUID NOT NULL,
    "criadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consentiuEm" TIMESTAMPTZ(3),
    "clienteId" TEXT,
    "instalouEm" TIMESTAMPTZ(3),
    "ultimaVisitaEm" TIMESTAMPTZ(3),
    "rotas" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "stories_visitas_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stories_visitas_criadoEm_idx" ON "stories_visitas" ("criadoEm");
CREATE INDEX "stories_visitas_clienteId_criadoEm_idx" ON "stories_visitas" ("clienteId", "criadoEm");

ALTER TABLE "stories_visitas" ADD CONSTRAINT "stories_visitas_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

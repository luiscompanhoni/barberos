CREATE TABLE "campeonato_vendas_planos" (
    "id" TEXT NOT NULL,
    "campeonatoId" TEXT NOT NULL,
    "participanteId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "assinaturaId" TEXT NOT NULL,
    "registradaEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campeonato_vendas_planos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "campeonato_vendas_planos_assinaturaId_key" ON "campeonato_vendas_planos"("assinaturaId");
CREATE UNIQUE INDEX "camp_vendas_camp_cliente_key" ON "campeonato_vendas_planos"("campeonatoId", "clienteId");
CREATE INDEX "camp_vendas_camp_part_idx" ON "campeonato_vendas_planos"("campeonatoId", "participanteId");

ALTER TABLE "campeonato_vendas_planos" ADD CONSTRAINT "camp_vendas_participante_fk"
  FOREIGN KEY ("campeonatoId", "participanteId") REFERENCES "campeonato_participantes"("campeonatoId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "campeonato_vendas_planos" ADD CONSTRAINT "camp_vendas_cliente_fk"
  FOREIGN KEY ("clienteId") REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campeonato_vendas_planos" ADD CONSTRAINT "camp_vendas_assinatura_fk"
  FOREIGN KEY ("assinaturaId") REFERENCES "assinaturas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

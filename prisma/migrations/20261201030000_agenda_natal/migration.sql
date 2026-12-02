ALTER TABLE "configuracao" ADD COLUMN "agendaNatalBarbeiroId" TEXT,
  ADD COLUMN "agendaNatalServicoId" TEXT;
ALTER TABLE "agendamentos" ADD COLUMN "agendaEspecial" BOOLEAN NOT NULL DEFAULT false;

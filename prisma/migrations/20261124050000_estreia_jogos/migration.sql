ALTER TYPE "OrigemJogada" ADD VALUE 'ESTREIA';
CREATE TABLE "estreias_jogos" (
    "clienteId" TEXT PRIMARY KEY REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "jogoPremiadoId" TEXT NOT NULL CHECK ("jogoPremiadoId" IN ('roleta','caixa-black','raspadinha')),
    "cadastroEm" TIMESTAMPTZ(3) NOT NULL,
    "inicioEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "concluidaEm" TIMESTAMPTZ(3)
);

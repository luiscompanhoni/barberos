-- CreateTable
CREATE TABLE "campeonatos" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "inicio" TIMESTAMPTZ(3) NOT NULL,
    "fim" TIMESTAMPTZ(3) NOT NULL,
    "publicadoEm" TIMESTAMPTZ(3),
    "encerradoEm" TIMESTAMPTZ(3),
    "donoUsuarioId" TEXT NOT NULL,
    "revisorUsuarioId" TEXT,
    "pisoViews" INTEGER NOT NULL,
    "metaViews" INTEGER NOT NULL DEFAULT 500000,
    "baseViews" INTEGER,
    "viewsBlack" INTEGER,
    "viewsBlackEm" TIMESTAMPTZ(3),
    "contatos" INTEGER NOT NULL DEFAULT 0,
    "agendados" INTEGER NOT NULL DEFAULT 0,
    "atendidos" INTEGER NOT NULL DEFAULT 0,
    "lembreteMinuto" INTEGER NOT NULL DEFAULT 540,

    CONSTRAINT "campeonatos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campeonato_participantes" (
    "id" TEXT NOT NULL,
    "campeonatoId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "dupla" INTEGER NOT NULL,
    "aceitaLembrete" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "campeonato_participantes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campeonato_contas" (
    "id" TEXT NOT NULL,
    "campeonatoId" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "instagramId" TEXT,
    "tokenCifrado" TEXT,
    "expiraEm" TIMESTAMPTZ(3),
    "falha" TEXT,

    CONSTRAINT "campeonato_contas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campeonato_reels" (
    "id" TEXT NOT NULL,
    "campeonatoId" TEXT NOT NULL,
    "participanteId" TEXT NOT NULL,
    "shortcode" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "compartilhado" BOOLEAN NOT NULL,
    "publicadoEm" TIMESTAMPTZ(3) NOT NULL,
    "inscritoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "conferidoEm" TIMESTAMPTZ(3),
    "motivoExclusao" TEXT,
    "instagramMediaId" TEXT,
    "ultimaTentativa" TIMESTAMPTZ(3),
    "falha" TEXT,

    CONSTRAINT "campeonato_reels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campeonato_medicoes" (
    "id" TEXT NOT NULL,
    "reelId" TEXT NOT NULL,
    "observadoEm" TIMESTAMPTZ(3) NOT NULL,
    "registradoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "origem" TEXT NOT NULL,
    "evidencia" TEXT,
    "views" INTEGER,
    "likes" INTEGER,
    "comments" INTEGER,
    "shares" INTEGER,
    "saved" INTEGER,
    "reach" INTEGER,
    "tempoMedioMs" INTEGER,

    CONSTRAINT "campeonato_medicoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campeonato_boletins" (
    "id" TEXT NOT NULL,
    "campeonatoId" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "corteEm" TIMESTAMPTZ(3) NOT NULL,
    "publicadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "posicoes" JSONB NOT NULL,
    "vencedores" INTEGER[],
    "checklist" JSONB,

    CONSTRAINT "campeonato_boletins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campeonato_envios" (
    "id" TEXT NOT NULL,
    "campeonatoId" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "criadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campeonato_envios_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "campeonato_participantes_campeonatoId_usuarioId_key" ON "campeonato_participantes"("campeonatoId", "usuarioId");

-- CreateIndex
CREATE UNIQUE INDEX "campeonato_participantes_campeonatoId_id_key" ON "campeonato_participantes"("campeonatoId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "campeonato_contas_campeonatoId_chave_key" ON "campeonato_contas"("campeonatoId", "chave");

-- CreateIndex
CREATE UNIQUE INDEX "campeonato_contas_campeonatoId_instagramId_key" ON "campeonato_contas"("campeonatoId", "instagramId");

-- CreateIndex
CREATE UNIQUE INDEX "campeonato_contas_campeonatoId_username_key" ON "campeonato_contas"("campeonatoId", "username");

-- CreateIndex
CREATE INDEX "campeonato_reels_campeonatoId_publicadoEm_idx" ON "campeonato_reels"("campeonatoId", "publicadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "campeonato_reels_campeonatoId_shortcode_key" ON "campeonato_reels"("campeonatoId", "shortcode");

-- CreateIndex
CREATE UNIQUE INDEX "campeonato_medicoes_reelId_observadoEm_origem_key" ON "campeonato_medicoes"("reelId", "observadoEm", "origem");

-- CreateIndex
CREATE INDEX "campeonato_boletins_campeonatoId_corteEm_idx" ON "campeonato_boletins"("campeonatoId", "corteEm");

-- CreateIndex
CREATE UNIQUE INDEX "campeonato_boletins_campeonatoId_chave_key" ON "campeonato_boletins"("campeonatoId", "chave");

-- CreateIndex
CREATE UNIQUE INDEX "campeonato_envios_campeonatoId_chave_usuarioId_key" ON "campeonato_envios"("campeonatoId", "chave", "usuarioId");

-- AddForeignKey
ALTER TABLE "campeonato_participantes" ADD CONSTRAINT "campeonato_participantes_campeonatoId_fkey" FOREIGN KEY ("campeonatoId") REFERENCES "campeonatos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campeonato_contas" ADD CONSTRAINT "campeonato_contas_campeonatoId_fkey" FOREIGN KEY ("campeonatoId") REFERENCES "campeonatos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campeonato_reels" ADD CONSTRAINT "campeonato_reels_campeonatoId_fkey" FOREIGN KEY ("campeonatoId") REFERENCES "campeonatos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campeonato_reels" ADD CONSTRAINT "campeonato_reels_campeonatoId_participanteId_fkey" FOREIGN KEY ("campeonatoId", "participanteId") REFERENCES "campeonato_participantes"("campeonatoId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campeonato_medicoes" ADD CONSTRAINT "campeonato_medicoes_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "campeonato_reels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campeonato_boletins" ADD CONSTRAINT "campeonato_boletins_campeonatoId_fkey" FOREIGN KEY ("campeonatoId") REFERENCES "campeonatos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campeonato_envios" ADD CONSTRAINT "campeonato_envios_campeonatoId_fkey" FOREIGN KEY ("campeonatoId") REFERENCES "campeonatos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE UNIQUE INDEX "jogadas_estreia_jogo_unico" ON "jogadas" ("clienteId","jogoId") WHERE "origem" = 'ESTREIA';
CREATE UNIQUE INDEX "jogadas_estreia_vitoria_unica" ON "jogadas" ("clienteId") WHERE "origem" = 'ESTREIA' AND "vitoria";

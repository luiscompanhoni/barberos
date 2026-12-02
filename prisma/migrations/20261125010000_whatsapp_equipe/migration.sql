BEGIN;

CREATE TABLE "acessos_whatsapp_equipe" (
  "id" TEXT PRIMARY KEY,
  "telefone" TEXT NOT NULL UNIQUE,
  "usuarioId" TEXT UNIQUE,
  "pessoaId" TEXT UNIQUE,
  "ativo" BOOLEAN NOT NULL DEFAULT false,
  "revisao" INTEGER NOT NULL DEFAULT 0,
  "atualizadoEm" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "acesso_whatsapp_titular" CHECK (num_nonnulls("usuarioId", "pessoaId") = 1),
  CONSTRAINT "acesso_whatsapp_numero" CHECK ("telefone" ~ '^[1-9][0-9]{9,14}$')
);
CREATE TYPE "EstadoComandoWhatsAppEquipe" AS ENUM ('CONFIRMACAO_EQUIPE', 'EM_ENVIO', 'AGUARDANDO_CLIENTE', 'EXECUTANDO', 'CONCLUIDO', 'RECUSADO', 'EXPIRADO', 'FALHOU');
CREATE TABLE "comandos_whatsapp_equipe" (
  "id" TEXT PRIMARY KEY,
  "codigo" TEXT NOT NULL UNIQUE,
  "acessoId" TEXT NOT NULL REFERENCES "acessos_whatsapp_equipe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "revisaoAcesso" INTEGER NOT NULL,
  "sessaoVersao" INTEGER NOT NULL,
  "papel" TEXT NOT NULL,
  "clienteTelefone" TEXT,
  "agendamentoId" TEXT,
  "dados" JSONB NOT NULL,
  "estado" "EstadoComandoWhatsAppEquipe" NOT NULL DEFAULT 'CONFIRMACAO_EQUIPE',
  "criadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiraEm" TIMESTAMPTZ(3) NOT NULL,
  "atualizadoEm" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "comandos_whatsapp_equipe_estado_expiraEm_idx" ON "comandos_whatsapp_equipe"("estado","expiraEm");
CREATE INDEX "comandos_whatsapp_equipe_acessoId_estado_idx" ON "comandos_whatsapp_equipe"("acessoId","estado");
CREATE INDEX "comandos_whatsapp_equipe_clienteTelefone_estado_idx" ON "comandos_whatsapp_equipe"("clienteTelefone","estado");
CREATE UNIQUE INDEX "comandos_whatsapp_equipe_uma_proposta_por_cliente"
  ON "comandos_whatsapp_equipe"("clienteTelefone")
  WHERE "estado" IN ('EM_ENVIO','AGUARDANDO_CLIENTE','EXECUTANDO') AND "clienteTelefone" IS NOT NULL;

CREATE TABLE "entradas_whatsapp_equipe" (
  "wamid" TEXT PRIMARY KEY,
  "criadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "entradas_whatsapp_equipe_criadoEm_idx" ON "entradas_whatsapp_equipe"("criadoEm");

ALTER TABLE "notificacoes" DROP CONSTRAINT "notificacoes_categoria_valida",
  ADD CONSTRAINT "notificacoes_categoria_valida"
  CHECK ("categoria" IN ('AGENDA', 'AVALIACAO', 'RECOMPRA', 'EQUIPE', 'TESTE', 'REMARCACAO_EQUIPE'));

COMMIT;

-- Linhas antigas seguem no canal padrão. A revisão de retorno ignora esta coluna.
ALTER TABLE "conversas" ADD COLUMN "whatsappDirect" BOOLEAN NOT NULL DEFAULT false;

-- CreateEnum
CREATE TYPE "UserTokenPurpose" AS ENUM ('EMAIL_VERIFICATION', 'PASSWORD_RESET');

-- DropIndex
DROP INDEX "notifications_status_created_at_idx";

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "organization_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mfa_last_used_step" INTEGER;

-- CreateTable
CREATE TABLE "user_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "purpose" "UserTokenPurpose" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_tokens_token_hash_key" ON "user_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "user_tokens_user_id_purpose_idx" ON "user_tokens"("user_id", "purpose");

-- CreateIndex
CREATE INDEX "notifications_status_next_attempt_at_idx" ON "notifications"("status", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───────── Escrito à mão (S1): privilégios, RLS e invariantes ─────────

-- E-mail é normalizado para minúsculas na aplicação; o banco garante para a unicidade não ser burlada por caixa.
ALTER TABLE "users" ADD CONSTRAINT "users_email_lowercase" CHECK (email = lower(email));
ALTER TABLE "athlete_accounts" ADD CONSTRAINT "athlete_accounts_email_lowercase" CHECK (email = lower(email));
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_expiry_after_creation" CHECK (expires_at > created_at);
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_expiry_after_creation" CHECK (expires_at > created_at);

-- E-mails da plataforma (organization_id nulo) entram na outbox só sem organização ativa, como a auditoria
-- de plataforma. A API não lê essas linhas (sem política de SELECT): grava com INSERT sem RETURNING.
CREATE POLICY platform_notification_insert ON notifications FOR INSERT
  WITH CHECK (organization_id IS NULL AND crm_current_org() IS NULL);

-- O worker é o despachante da outbox: lê e atualiza notificações de todas as organizações (DATABASE §6.1).
-- Só o papel app_worker recebe esta política; a API continua presa à organização ativa.
CREATE POLICY outbox_dispatch ON notifications TO app_worker
  USING (true)
  WITH CHECK (true);

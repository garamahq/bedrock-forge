ALTER TABLE "notification_channels"
  ADD COLUMN IF NOT EXISTS "telegram_bot_token_enc" TEXT,
  ADD COLUMN IF NOT EXISTS "telegram_chat_id" TEXT,
  ADD COLUMN IF NOT EXISTS "telegram_thread_id" TEXT;

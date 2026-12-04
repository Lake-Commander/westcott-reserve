ALTER TABLE public.customer_care_messages
  ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.customer_care_messages
  DROP CONSTRAINT IF EXISTS customer_care_messages_message_check,
  DROP CONSTRAINT IF EXISTS customer_care_messages_content_check,
  ADD CONSTRAINT customer_care_messages_message_check
    CHECK (char_length(message) BETWEEN 0 AND 5000),
  ADD CONSTRAINT customer_care_messages_content_check
    CHECK (char_length(message) > 0 OR attachments <> '[]'::jsonb);

ALTER TABLE public.support_chat_messages
  ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.support_chat_messages
  DROP CONSTRAINT IF EXISTS support_chat_messages_content_check,
  ADD CONSTRAINT support_chat_messages_content_check
    CHECK (char_length(message) > 0 OR attachments <> '[]'::jsonb);
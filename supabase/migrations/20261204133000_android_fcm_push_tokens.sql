ALTER TABLE public.push_tokens
  ADD COLUMN IF NOT EXISTS fcm_token TEXT;
CREATE TABLE IF NOT EXISTS public.web_push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  subscription JSONB NOT NULL CHECK (
    jsonb_typeof(subscription) = 'object'
    AND subscription ? 'endpoint'
    AND subscription ? 'keys'
  ),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS web_push_subscriptions_user_id_idx
  ON public.web_push_subscriptions (user_id);

ALTER TABLE public.web_push_subscriptions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.web_push_subscriptions TO authenticated;
REVOKE ALL ON public.web_push_subscriptions FROM anon;

DROP POLICY IF EXISTS "Users can read own web push subscriptions" ON public.web_push_subscriptions;
CREATE POLICY "Users can read own web push subscriptions"
  ON public.web_push_subscriptions FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_account_active());

DROP POLICY IF EXISTS "Users can register own web push subscriptions" ON public.web_push_subscriptions;
CREATE POLICY "Users can register own web push subscriptions"
  ON public.web_push_subscriptions FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_account_active());

DROP POLICY IF EXISTS "Users can update own web push subscriptions" ON public.web_push_subscriptions;
CREATE POLICY "Users can update own web push subscriptions"
  ON public.web_push_subscriptions FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_account_active())
  WITH CHECK (auth.uid() = user_id AND public.is_account_active());

DROP POLICY IF EXISTS "Users can remove own web push subscriptions" ON public.web_push_subscriptions;
CREATE POLICY "Users can remove own web push subscriptions"
  ON public.web_push_subscriptions FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

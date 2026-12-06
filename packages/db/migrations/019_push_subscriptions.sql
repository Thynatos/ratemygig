-- ============================================
-- Web Push subscriptions
-- Migration: 019_push_subscriptions.sql
-- ============================================
-- One row per (user, browser). The browser creates the subscription with the
-- Push API and the app stores it here; the send-push Edge Function reads these
-- rows with the service role and deletes the ones a push service reports gone
-- (404/410). Owners can see, add, refresh and remove only their own rows.
--
-- Numbered 019 because 016-018 were taken before Sprint 9 started.
--
-- There is deliberately no notify_push column on user_preferences. Opting in is
-- per browser, so the row IS the opt-in: turning the toggle off deletes this
-- browser's row, and a second device keeps receiving until it opts out itself.
-- Per-type opt-outs (notify_artist_events and friends) already gate which rows
-- reach public.notifications, and send-push re-checks them before sending.
--
-- Apply this BEFORE setting VITE_VAPID_PUBLIC_KEY in Vercel: that variable is
-- what makes the toggle appear, and its first write needs this table.

-- ============================================
-- 1. Table
-- ============================================
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL
    CHECK (endpoint LIKE 'https://%' AND char_length(endpoint) <= 2048),
  keys JSONB NOT NULL
    CHECK (jsonb_typeof(keys) = 'object'
      AND keys->>'p256dh' IS NOT NULL AND keys->>'auth' IS NOT NULL),
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  UNIQUE(user_id, endpoint)
);

-- ============================================
-- 2. Row level security: owner only
-- ============================================
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Push subscriptions are viewable by owner" ON public.push_subscriptions;
CREATE POLICY "Push subscriptions are viewable by owner"
  ON public.push_subscriptions FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can insert own push subscriptions"
  ON public.push_subscriptions FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Needed by upsert: re-saving a browser's subscription (refreshed keys) is an
-- ON CONFLICT DO UPDATE, which PostgREST only allows with an UPDATE policy.
DROP POLICY IF EXISTS "Users can update own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can update own push subscriptions"
  ON public.push_subscriptions FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can delete own push subscriptions"
  ON public.push_subscriptions FOR DELETE
  USING (auth.uid() = user_id);

-- ============================================
-- MANUAL VERIFICATION (paste into Supabase SQL editor)
-- ============================================
-- Replace <USER_UUID> and <OTHER_USER_UUID> with two real auth users first.
-- Every block below rolls back, so nothing is left behind.
--
-- 1) The owner can write and read their own row; nobody else's:
--
--    BEGIN;
--    SELECT set_config('request.jwt.claims', '{"sub":"<USER_UUID>","role":"authenticated"}', true);
--    SET LOCAL ROLE authenticated;
--
--    INSERT INTO public.push_subscriptions (user_id, endpoint, keys)
--    VALUES ('<USER_UUID>', 'https://fcm.googleapis.com/fcm/send/verify-001',
--            '{"p256dh":"verify-p256dh","auth":"verify-auth"}');
--
--    SELECT COUNT(*) AS should_be_1 FROM public.push_subscriptions;
--    ROLLBACK;
--
-- 2) Writing a row for someone else must fail with a row-level-security error:
--
--    BEGIN;
--    SELECT set_config('request.jwt.claims', '{"sub":"<USER_UUID>","role":"authenticated"}', true);
--    SET LOCAL ROLE authenticated;
--
--    INSERT INTO public.push_subscriptions (user_id, endpoint, keys)
--    VALUES ('<OTHER_USER_UUID>', 'https://fcm.googleapis.com/fcm/send/verify-002',
--            '{"p256dh":"verify-p256dh","auth":"verify-auth"}');
--    ROLLBACK;
--
-- 3) Re-saving the same browser is an upsert, not a duplicate (needs the UPDATE policy):
--
--    BEGIN;
--    SELECT set_config('request.jwt.claims', '{"sub":"<USER_UUID>","role":"authenticated"}', true);
--    SET LOCAL ROLE authenticated;
--
--    INSERT INTO public.push_subscriptions (user_id, endpoint, keys)
--    VALUES ('<USER_UUID>', 'https://fcm.googleapis.com/fcm/send/verify-003',
--            '{"p256dh":"one","auth":"one"}')
--    ON CONFLICT (user_id, endpoint) DO UPDATE SET keys = EXCLUDED.keys;
--    INSERT INTO public.push_subscriptions (user_id, endpoint, keys)
--    VALUES ('<USER_UUID>', 'https://fcm.googleapis.com/fcm/send/verify-003',
--            '{"p256dh":"two","auth":"two"}')
--    ON CONFLICT (user_id, endpoint) DO UPDATE SET keys = EXCLUDED.keys;
--
--    SELECT COUNT(*) AS should_be_1, MAX(keys->>'p256dh') AS should_be_two
--    FROM public.push_subscriptions;
--    ROLLBACK;
--
-- 4) The shape checks refuse a plain-http endpoint and keys without both parts:
--
--    BEGIN;
--    INSERT INTO public.push_subscriptions (user_id, endpoint, keys)
--    VALUES ('<USER_UUID>', 'http://example.com/push', '{"p256dh":"a","auth":"b"}');   -- check violation
--    ROLLBACK;
--
--    BEGIN;
--    INSERT INTO public.push_subscriptions (user_id, endpoint, keys)
--    VALUES ('<USER_UUID>', 'https://fcm.googleapis.com/fcm/send/verify-004', '{"p256dh":"a"}');   -- check violation
--    ROLLBACK;
--
-- 5) Deleting a user deletes their subscriptions (ON DELETE CASCADE): confirm with
--    \d public.push_subscriptions that user_id references auth.users ON DELETE CASCADE.
--
-- 6) After the send-push function and the Database Webhook are set up (DEPLOYMENT.md,
--    "PWA + Web Push"), subscribe a browser from Profile and insert a notification for
--    that user. A push should arrive within a few seconds:
--
--    INSERT INTO public.notifications (user_id, type, title, body, link)
--    VALUES ('<USER_UUID>', 'event_reminder', 'Push test', 'It works.', '/notifications?push-test=1');
--
--    The dedupe index allows one row per (user, type, link), so repeat the test with
--    push-test=2, push-test=3 and so on. After turning the switch off, a fresh insert
--    must produce no push.
--
--    Cleanup:
--
--    DELETE FROM public.notifications
--    WHERE user_id = '<USER_UUID>' AND type = 'event_reminder' AND link LIKE '/notifications?push-test=%';

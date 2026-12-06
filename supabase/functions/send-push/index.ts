import '@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { sendNotification } from 'npm:web-push@4.0.0'
import { createSendPushHandler, type PushPreferences, type PushSubscriptionRow } from './handler.ts'

// send-push: fans one new public.notifications row out to that user's browsers
// as Web Push messages. A Database Webhook (table notifications, INSERT) calls it
// with the shared secret in x-webhook-secret; the browser never does.
//
// Edge Function secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
// (mailto: or https: contact), PUSH_WEBHOOK_SECRET. SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided by the platform. verify_jwt is off in
// config.toml: the webhook has no user session, so the shared secret is the check.

const MAX_SUBSCRIPTIONS_PER_USER = 20
const PUSH_TIMEOUT_MS = 8000
// Hold an undelivered message for a day (a phone that is off), not the four-week default.
const PUSH_TTL_SECONDS = 24 * 60 * 60

const publicKey = Deno.env.get('VAPID_PUBLIC_KEY')?.trim()
const privateKey = Deno.env.get('VAPID_PRIVATE_KEY')?.trim()
const subject = Deno.env.get('VAPID_SUBJECT')?.trim()

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const admin =
    supabaseUrl && serviceRoleKey
        ? createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
        : null

function requireAdmin() {
    if (!admin) throw new Error('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set')
    return admin
}

Deno.serve(
    createSendPushHandler({
        webhookSecret: Deno.env.get('PUSH_WEBHOOK_SECRET')?.trim() || undefined,
        vapidConfigured: Boolean(publicKey && privateKey && subject),
        loadSubscriptions: async userId => {
            const { data, error } = await requireAdmin()
                .from('push_subscriptions')
                .select('id, endpoint, keys')
                .eq('user_id', userId)
                .limit(MAX_SUBSCRIPTIONS_PER_USER)
            if (error) throw error
            return (data ?? []) as PushSubscriptionRow[]
        },
        loadPreferences: async userId => {
            const { data, error } = await requireAdmin()
                .from('user_preferences')
                .select('notify_artist_events, notify_venue_events, notify_new_reviews, notify_comments, notify_reactions')
                .eq('user_id', userId)
                .maybeSingle()
            if (error) throw error
            return data as PushPreferences | null
        },
        deleteSubscriptions: async ids => {
            const { error } = await requireAdmin().from('push_subscriptions').delete().in('id', ids)
            if (error) throw error
        },
        sendNotification: async (subscription, payload) => {
            await sendNotification(subscription, payload, {
                vapidDetails: { subject: subject as string, publicKey: publicKey as string, privateKey: privateKey as string },
                TTL: PUSH_TTL_SECONDS,
                urgency: 'normal',
                timeout: PUSH_TIMEOUT_MS,
            })
        },
        log: (message, detail) => console.error(`send-push: ${message}`, detail ?? ''),
    })
)

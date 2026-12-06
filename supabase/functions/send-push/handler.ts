// Request handling for send-push, with every side effect injected so the vitest
// suite can drive it without Deno, web-push or the network. index.ts wires the
// real dependencies.
//
// Called by a Supabase Database Webhook on INSERT into public.notifications,
// never by the browser. The body is { type, table, schema, record, old_record };
// authentication is a shared secret in the x-webhook-secret header.

import {
    PREFERENCE_BY_TYPE,
    buildPushPayload,
    isTrustedPushEndpoint,
    parseNotificationRecord,
    secretsMatch,
    type PreferenceKey,
} from './payload.ts'

export type SendPushErrorCode =
    | 'method_not_allowed'
    | 'not_configured'
    | 'unauthorized'
    | 'invalid_input'
    | 'storage_error'

export const WEBHOOK_SECRET_HEADER = 'x-webhook-secret'

export interface PushSubscriptionRow {
    id: string
    endpoint: string
    keys: { p256dh: string; auth: string }
}

export type PushPreferences = Partial<Record<PreferenceKey, boolean | null>>

export interface SendPushDeps {
    /** Shared secret the Database Webhook sends; lives only in Edge Function secrets. */
    webhookSecret: string | undefined
    /** False when the VAPID key pair or subject is missing. */
    vapidConfigured: boolean
    loadSubscriptions: (userId: string) => Promise<PushSubscriptionRow[]>
    /** The user's user_preferences row, or null when they never saved one (everything defaults on). */
    loadPreferences: (userId: string) => Promise<PushPreferences | null>
    deleteSubscriptions: (ids: string[]) => Promise<void>
    /** Rejects with an error carrying the push service's HTTP `statusCode` when it refuses. */
    sendNotification: (subscription: { endpoint: string; keys: PushSubscriptionRow['keys'] }, payload: string) => Promise<void>
    log?: (message: string, detail?: unknown) => void
}

export interface SendPushSummary {
    status: 'sent' | 'skipped'
    reason?: 'not_a_notification_insert' | 'opted_out' | 'no_subscriptions'
    sent: number
    pruned: number
    failed: number
    rejected: number
}

function json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    })
}

function fail(status: number, code: SendPushErrorCode, message: string): Response {
    return json(status, { error: { code, message } })
}

function summary(partial: Partial<SendPushSummary> & Pick<SendPushSummary, 'status'>): Response {
    return json(200, { sent: 0, pruned: 0, failed: 0, rejected: 0, ...partial })
}

// A push service answers 404 or 410 once a subscription is gone for good
// (browser data cleared, permission revoked, app uninstalled).
function isGone(error: unknown): boolean {
    const status = typeof error === 'object' && error !== null ? (error as { statusCode?: unknown }).statusCode : undefined
    return status === 404 || status === 410
}

export function createSendPushHandler(deps: SendPushDeps): (req: Request) => Promise<Response> {
    return async function handle(req: Request): Promise<Response> {
        if (req.method !== 'POST') {
            return fail(405, 'method_not_allowed', 'Use POST.')
        }

        // Fail closed: with no secret configured nobody, including a caller that
        // sends no header, is let through.
        if (!deps.webhookSecret) {
            deps.log?.('PUSH_WEBHOOK_SECRET is not set')
            return fail(500, 'not_configured', 'send-push is not configured.')
        }
        if (!secretsMatch(req.headers.get(WEBHOOK_SECRET_HEADER), deps.webhookSecret)) {
            return fail(401, 'unauthorized', 'Missing or wrong webhook secret.')
        }
        if (!deps.vapidConfigured) {
            deps.log?.('VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY or VAPID_SUBJECT is not set')
            return fail(500, 'not_configured', 'send-push is not configured.')
        }

        let body: unknown
        try {
            body = await req.json()
        } catch {
            return fail(400, 'invalid_input', 'Send the Database Webhook JSON body.')
        }
        if (typeof body !== 'object' || body === null || Array.isArray(body)) {
            return fail(400, 'invalid_input', 'Send the Database Webhook JSON body.')
        }

        const envelope = body as Record<string, unknown>
        if (envelope.type !== 'INSERT' || envelope.table !== 'notifications' || envelope.schema !== 'public') {
            return summary({ status: 'skipped', reason: 'not_a_notification_insert' })
        }

        const record = parseNotificationRecord(envelope.record)
        if (!record) {
            return fail(400, 'invalid_input', 'The webhook record is not a notifications row.')
        }

        try {
            const gate = PREFERENCE_BY_TYPE[record.type]
            if (gate) {
                const preferences = await deps.loadPreferences(record.user_id)
                if (preferences?.[gate] === false) {
                    return summary({ status: 'skipped', reason: 'opted_out' })
                }
            }

            const subscriptions = await deps.loadSubscriptions(record.user_id)
            if (subscriptions.length === 0) {
                return summary({ status: 'skipped', reason: 'no_subscriptions' })
            }

            const trusted = subscriptions.filter(subscription => isTrustedPushEndpoint(subscription.endpoint))
            const rejected = subscriptions.length - trusted.length
            if (rejected > 0) deps.log?.(`${rejected} subscription(s) skipped: endpoint is not a known push service`)

            const payload = JSON.stringify(buildPushPayload(record))
            const results = await Promise.allSettled(
                trusted.map(subscription =>
                    Promise.resolve().then(() =>
                        deps.sendNotification({ endpoint: subscription.endpoint, keys: subscription.keys }, payload)
                    )
                )
            )

            let sent = 0
            let failed = 0
            const gone: string[] = []
            results.forEach((result, index) => {
                if (result.status === 'fulfilled') {
                    sent += 1
                } else if (isGone(result.reason)) {
                    gone.push(trusted[index].id)
                } else {
                    failed += 1
                    deps.log?.('push send failed', result.reason)
                }
            })

            let pruned = 0
            if (gone.length > 0) {
                try {
                    await deps.deleteSubscriptions(gone)
                    pruned = gone.length
                } catch (error) {
                    deps.log?.('could not prune expired subscriptions', error)
                }
            }

            return summary({ status: 'sent', sent, pruned, failed, rejected })
        } catch (error) {
            deps.log?.('send-push storage error', error)
            return fail(500, 'storage_error', 'Could not read subscriptions.')
        }
    }
}

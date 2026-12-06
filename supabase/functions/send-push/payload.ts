// Pure helpers for the send-push Edge Function: turn a `notifications` row into
// the message a browser shows, and decide which rows and endpoints are safe.
//
// No imports and no Deno globals, on purpose: the web app's vitest suite imports
// this file directly (apps/web/src/features/notifications/api/
// send-push-function.test.ts), so it has to run unchanged under Deno and Node.
//
// The message shape is read by apps/web/src/sw/push.ts, which re-validates every
// field; keep the two in step.

export type PreferenceKey =
    | 'notify_artist_events'
    | 'notify_venue_events'
    | 'notify_new_reviews'
    | 'notify_comments'
    | 'notify_reactions'

// The per-type opt-outs from migration 013. Types without a switch
// (event_reminder, friend_attendance) always send.
export const PREFERENCE_BY_TYPE: Readonly<Record<string, PreferenceKey>> = {
    artist_event: 'notify_artist_events',
    venue_event: 'notify_venue_events',
    new_review: 'notify_new_reviews',
    new_comment: 'notify_comments',
    review_reaction: 'notify_reactions',
}

export const TITLE_MAX = 80
export const BODY_MAX = 140
export const FALLBACK_PATH = '/notifications'

const PATH_MAX = 500
const TAG_MAX = 64
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Opening, closing, comment and doctype tags. A lone "<" ("I <3 this") is not markup and stays.
const HTML_TAG = /<\/?[a-z!][^>]*>/gi

export interface NotificationRecord {
    id: string
    user_id: string
    type: string
    title: string
    body: string | null
    link: string | null
}

export interface PushPayload {
    title: string
    body: string
    url: string
    tag: string
    type: string
}

function isControl(character: string): boolean {
    const code = character.charCodeAt(0)
    return code < 32 || code === 127
}

/**
 * Plain text for a notification: tags removed, control characters and runs of
 * whitespace collapsed, cut to `max` code points with an ellipsis. Notification
 * APIs render text, never HTML; this keeps markup out of the payload anyway.
 */
export function cleanText(value: unknown, max: number): string {
    if (typeof value !== 'string') return ''
    const text = value
        .replace(HTML_TAG, ' ')
        .split('')
        .map(character => (isControl(character) ? ' ' : character))
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
    const characters = Array.from(text)
    if (characters.length <= max) return text
    return `${characters.slice(0, max - 1).join('').trimEnd()}…`
}

/** A same-origin path ("/events/1"), or the notifications page. Never a full URL or "//host". */
export function safeLinkPath(link: unknown): string {
    if (typeof link !== 'string') return FALLBACK_PATH
    const path = link.trim()
    if (path.length === 0 || path.length > PATH_MAX) return FALLBACK_PATH
    if (!/^\/(?![/\\])/.test(path)) return FALLBACK_PATH
    if (path.includes('\\') || Array.from(path).some(isControl)) return FALLBACK_PATH
    return path
}

/** Validates the `record` of a Database Webhook INSERT on public.notifications. */
export function parseNotificationRecord(value: unknown): NotificationRecord | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const record = value as Record<string, unknown>

    const { id, user_id: userId, type, title, body, link } = record
    if (typeof id !== 'string' || id.length === 0 || id.length > 100) return null
    if (typeof userId !== 'string' || !UUID.test(userId)) return null
    if (typeof type !== 'string' || type.length === 0 || type.length > 50) return null
    if (typeof title !== 'string' || title.trim().length === 0) return null
    if (body !== null && body !== undefined && typeof body !== 'string') return null
    if (link !== null && link !== undefined && typeof link !== 'string') return null

    return {
        id,
        user_id: userId,
        type,
        title,
        body: typeof body === 'string' ? body : null,
        link: typeof link === 'string' ? link : null,
    }
}

export function buildPushPayload(record: NotificationRecord): PushPayload {
    return {
        title: cleanText(record.title, TITLE_MAX) || 'ratemygig',
        body: cleanText(record.body, BODY_MAX),
        url: safeLinkPath(record.link),
        // The notification id: a retried delivery replaces itself instead of stacking.
        tag: cleanText(record.id, TAG_MAX),
        type: record.type,
    }
}

// The push services behind the browsers that implement Web Push. A subscription
// row is user-supplied, and sending means this function POSTs to its endpoint, so
// only these hosts are ever contacted. A new vendor means one line here.
const PUSH_SERVICE_HOSTS = [
    'fcm.googleapis.com', // Chrome, Edge, Brave, Opera, Samsung Internet (Android and desktop)
    'android.googleapis.com',
    'push.services.mozilla.com', // Firefox (updates.push.services.mozilla.com)
    'push.apple.com', // Safari / iOS (web.push.apple.com)
    'notify.windows.com', // Edge on Windows (*.notify.windows.com)
]

export function isTrustedPushEndpoint(endpoint: unknown): boolean {
    if (typeof endpoint !== 'string' || endpoint.length > 2048) return false
    let url: URL
    try {
        url = new URL(endpoint)
    } catch {
        return false
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false
    if (url.port !== '' && url.port !== '443') return false
    const host = url.hostname.toLowerCase()
    return PUSH_SERVICE_HOSTS.some(allowed => host === allowed || host.endsWith(`.${allowed}`))
}

/** Compares two secrets in time that depends only on their lengths. */
export function secretsMatch(provided: string | null, expected: string): boolean {
    if (provided === null) return false
    const length = Math.max(provided.length, expected.length)
    let difference = provided.length ^ expected.length
    for (let i = 0; i < length; i += 1) {
        difference |= (provided.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0)
    }
    return difference === 0
}

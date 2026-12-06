// What the service worker does with a push and with a click on its
// notification. Pure on purpose: no DOM, no worker globals, relative imports
// only (the worker bundle does not resolve the app's path aliases).
//
// The message is built by supabase/functions/send-push/payload.ts as JSON
// { title, body, url, tag }. Everything is re-checked here: a worker that
// trusts its payload turns a bad row into an open redirect.

export interface PushMessage {
    title: string
    body: string
    url: string
    tag: string | undefined
}

export const FALLBACK_TITLE = 'ratemygig'
export const FALLBACK_BODY = 'You have a new notification.'
export const FALLBACK_PATH = '/notifications'

const MAX_TITLE = 120
const MAX_BODY = 240
const MAX_PATH = 500
const MAX_TAG = 100

function isControl(character: string): boolean {
    const code = character.charCodeAt(0)
    return code < 32 || code === 127
}

function asText(value: unknown, max: number): string {
    if (typeof value !== 'string') return ''
    const spaced = Array.from(value, character => (isControl(character) ? ' ' : character)).join('')
    return spaced.replace(/\s+/g, ' ').trim().slice(0, max)
}

// A same-origin path and nothing else: "/events/1" yes; "//evil.example",
// "/\evil.example", "https://evil.example" and "javascript:" no.
export function safeNotificationPath(value: unknown): string {
    if (typeof value !== 'string') return FALLBACK_PATH
    const path = value.trim()
    if (path.length === 0 || path.length > MAX_PATH) return FALLBACK_PATH
    if (!/^\/(?![/\\])/.test(path)) return FALLBACK_PATH
    if (path.includes('\\') || Array.from(path).some(isControl)) return FALLBACK_PATH
    return path
}

// Never throws and never returns nothing: browsers that require a visible
// notification per push would otherwise show a generic "updated in the
// background" message.
export function parsePushData(raw: string | null | undefined): PushMessage {
    let data: unknown = null
    if (raw) {
        try {
            data = JSON.parse(raw)
        } catch {
            data = null
        }
    }
    const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
    const tag = asText(record.tag, MAX_TAG)
    return {
        title: asText(record.title, MAX_TITLE) || FALLBACK_TITLE,
        body: asText(record.body, MAX_BODY) || FALLBACK_BODY,
        url: safeNotificationPath(record.url),
        tag: tag || undefined,
    }
}

// The absolute URL to open for a click, re-checked against the worker's own
// origin even though safeNotificationPath already refused foreign targets.
export function resolveClickTarget(value: unknown, origin: string): string {
    const path = safeNotificationPath(value)
    try {
        const target = new URL(path, origin)
        if (target.origin === origin) return target.href
    } catch {
        // fall through to the fallback
    }
    return new URL(FALLBACK_PATH, origin).href
}

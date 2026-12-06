import { describe, expect, it, vi, type Mock } from 'vitest'
import {
    BODY_MAX,
    FALLBACK_PATH,
    PREFERENCE_BY_TYPE,
    TITLE_MAX,
    buildPushPayload,
    cleanText,
    isTrustedPushEndpoint,
    parseNotificationRecord,
    safeLinkPath,
    secretsMatch,
} from '../../../../../../supabase/functions/send-push/payload.ts'
import {
    WEBHOOK_SECRET_HEADER,
    createSendPushHandler,
    type PushSubscriptionRow,
    type SendPushDeps,
} from '../../../../../../supabase/functions/send-push/handler.ts'
import { parsePushData } from '../../../sw/push'

// supabase/functions/send-push is Deno code with no imports beyond its own
// files (index.ts, which imports web-push, is not loaded here), so payload.ts and
// handler.ts run unchanged. These tests never touch the network.

const USER_ID = '6f1d2c3b-0a4e-4b8e-9c7d-1a2b3c4d5e6f'
const SECRET = 'webhook-secret-for-tests'

const ROW = {
    id: 'n-1',
    user_id: USER_ID,
    type: 'new_comment',
    title: 'Sam commented on your review',
    body: 'Brilliant night, the encore was unreal',
    link: '/r/abc',
    is_read: false,
    created_at: '2026-12-06T10:00:00Z',
}

describe('cleanText', () => {
    it('strips markup, control characters and runs of whitespace', () => {
        expect(cleanText('<b>Loud</b>  night\n\tout', 100)).toBe('Loud night out')
        expect(cleanText('<script>alert(1)</script>Hi', 100)).toBe('alert(1) Hi')
        expect(cleanText('<img src=x onerror=alert(1)>Hi', 100)).toBe('Hi')
        expect(cleanText('a\u0000b\u001fc', 100)).toBe('a b c')
    })

    it('leaves text that merely contains angle brackets', () => {
        expect(cleanText('I <3 this & that > the rest', 100)).toBe('I <3 this & that > the rest')
    })

    it('cuts to the limit with an ellipsis', () => {
        const out = cleanText('x'.repeat(500), 20)
        expect(Array.from(out)).toHaveLength(20)
        expect(out.endsWith('…')).toBe(true)
        expect(cleanText('short', 20)).toBe('short')
    })

    it('never splits a character made of two UTF-16 units', () => {
        const out = cleanText('\u{1F3B8}'.repeat(50), 10)
        expect(Array.from(out)).toHaveLength(10)
        expect(out).toBe(`${'\u{1F3B8}'.repeat(9)}…`)
        expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    })

    it('is empty for a non-string', () => {
        for (const value of [undefined, null, 4, {}, []]) expect(cleanText(value, 10)).toBe('')
    })
})

describe('safeLinkPath', () => {
    it('keeps same-origin paths', () => {
        expect(safeLinkPath('/events/42')).toBe('/events/42')
        expect(safeLinkPath('/r/abc?x=1')).toBe('/r/abc?x=1')
    })

    it.each(['//evil.example', '/\\evil.example', 'https://evil.example/x', 'javascript:alert(1)', 'events/1', '', '/a\nb'])(
        'falls back to /notifications for %j',
        value => {
            expect(safeLinkPath(value)).toBe(FALLBACK_PATH)
        }
    )

    it('falls back for null, non-strings and over-long paths', () => {
        expect(safeLinkPath(null)).toBe(FALLBACK_PATH)
        expect(safeLinkPath(12)).toBe(FALLBACK_PATH)
        expect(safeLinkPath(`/${'a'.repeat(600)}`)).toBe(FALLBACK_PATH)
    })
})

describe('parseNotificationRecord', () => {
    it('accepts a notifications row and keeps only what the push needs', () => {
        expect(parseNotificationRecord(ROW)).toEqual({
            id: 'n-1',
            user_id: USER_ID,
            type: 'new_comment',
            title: 'Sam commented on your review',
            body: 'Brilliant night, the encore was unreal',
            link: '/r/abc',
        })
    })

    it('allows a missing body or link', () => {
        expect(parseNotificationRecord({ ...ROW, body: null, link: undefined })).toMatchObject({ body: null, link: null })
    })

    it.each([
        ['a non-object', 'row'],
        ['null', null],
        ['an array', [ROW]],
        ['no id', { ...ROW, id: undefined }],
        ['a non-uuid user', { ...ROW, user_id: "1'; drop table x" }],
        ['no type', { ...ROW, type: '' }],
        ['a blank title', { ...ROW, title: '   ' }],
        ['a numeric body', { ...ROW, body: 5 }],
        ['an object link', { ...ROW, link: {} }],
    ])('rejects %s', (_label, value) => {
        expect(parseNotificationRecord(value)).toBeNull()
    })
})

describe('buildPushPayload', () => {
    it('builds the message the worker reads', () => {
        const record = parseNotificationRecord(ROW)!
        expect(buildPushPayload(record)).toEqual({
            title: 'Sam commented on your review',
            body: 'Brilliant night, the encore was unreal',
            url: '/r/abc',
            tag: 'n-1',
            type: 'new_comment',
        })
    })

    it('truncates long titles and bodies and never carries raw HTML', () => {
        const record = parseNotificationRecord({
            ...ROW,
            title: `<h1>${'T'.repeat(300)}</h1>`,
            body: `<a href="https://evil.example">${'b'.repeat(500)}</a>`,
            link: 'https://evil.example/phish',
        })!
        const payload = buildPushPayload(record)
        expect(Array.from(payload.title)).toHaveLength(TITLE_MAX)
        expect(Array.from(payload.body)).toHaveLength(BODY_MAX)
        expect(JSON.stringify(payload)).not.toMatch(/<|>/)
        expect(payload.url).toBe(FALLBACK_PATH)
    })

    it('falls back to the app name when the title cleans to nothing', () => {
        const record = parseNotificationRecord({ ...ROW, title: '<br>' })!
        expect(buildPushPayload(record).title).toBe('ratemygig')
    })

    it('stays within the 4 KB a push message may carry', () => {
        const record = parseNotificationRecord({ ...ROW, title: 'é'.repeat(500), body: '\u{1F3B8}'.repeat(500) })!
        expect(new TextEncoder().encode(JSON.stringify(buildPushPayload(record))).length).toBeLessThan(4096)
    })

    it('round-trips through the service worker parser', () => {
        const record = parseNotificationRecord(ROW)!
        const message = parsePushData(JSON.stringify(buildPushPayload(record)))
        expect(message).toEqual({
            title: 'Sam commented on your review',
            body: 'Brilliant night, the encore was unreal',
            url: '/r/abc',
            tag: 'n-1',
        })
    })
})

describe('PREFERENCE_BY_TYPE', () => {
    it('maps the five migration 013 types to their opt-out columns', () => {
        expect(PREFERENCE_BY_TYPE).toEqual({
            artist_event: 'notify_artist_events',
            venue_event: 'notify_venue_events',
            new_review: 'notify_new_reviews',
            new_comment: 'notify_comments',
            review_reaction: 'notify_reactions',
        })
    })
})

describe('isTrustedPushEndpoint', () => {
    it.each([
        'https://fcm.googleapis.com/fcm/send/abc',
        'https://updates.push.services.mozilla.com/wpush/v2/abc',
        'https://web.push.apple.com/abc',
        'https://wns2-par02p.notify.windows.com/w/?token=abc',
        'https://fcm.googleapis.com:443/fcm/send/abc',
    ])('trusts %s', endpoint => {
        expect(isTrustedPushEndpoint(endpoint)).toBe(true)
    })

    it.each([
        'http://fcm.googleapis.com/fcm/send/abc',
        'https://evil.example/fcm.googleapis.com',
        'https://fcm.googleapis.com.evil.example/x',
        'https://evilfcm.googleapis.com.example/x',
        'https://notgoogleapis.com/x',
        'https://169.254.169.254/latest/meta-data',
        'https://localhost/x',
        'https://user:pass@fcm.googleapis.com/x',
        'https://fcm.googleapis.com:8443/x',
        'ftp://fcm.googleapis.com/x',
        'not a url',
        '',
    ])('refuses %j', endpoint => {
        expect(isTrustedPushEndpoint(endpoint)).toBe(false)
    })

    it('refuses non-strings and over-long endpoints', () => {
        expect(isTrustedPushEndpoint(undefined)).toBe(false)
        expect(isTrustedPushEndpoint(`https://fcm.googleapis.com/${'a'.repeat(2100)}`)).toBe(false)
    })
})

describe('secretsMatch', () => {
    it('matches only the identical secret', () => {
        expect(secretsMatch(SECRET, SECRET)).toBe(true)
        expect(secretsMatch(`${SECRET}x`, SECRET)).toBe(false)
        expect(secretsMatch(SECRET.slice(0, -1), SECRET)).toBe(false)
        expect(secretsMatch('wrong-secret-for-tests!!', SECRET)).toBe(false)
        expect(secretsMatch(null, SECRET)).toBe(false)
        expect(secretsMatch('', SECRET)).toBe(false)
    })

    it('treats two empty strings as equal, which is why the handler refuses an unset secret before comparing', () => {
        expect(secretsMatch('', '')).toBe(true)
    })
})

const SUBSCRIPTIONS: PushSubscriptionRow[] = [
    { id: 'sub-chrome', endpoint: 'https://fcm.googleapis.com/fcm/send/chrome', keys: { p256dh: 'p1', auth: 'a1' } },
    { id: 'sub-firefox', endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/ff', keys: { p256dh: 'p2', auth: 'a2' } },
]

type TestDeps = SendPushDeps & {
    loadSubscriptions: Mock
    loadPreferences: Mock
    deleteSubscriptions: Mock
    sendNotification: Mock
    log: Mock
}

function makeDeps(overrides: Partial<SendPushDeps> = {}): TestDeps {
    return {
        webhookSecret: SECRET,
        vapidConfigured: true,
        loadSubscriptions: vi.fn().mockResolvedValue(SUBSCRIPTIONS),
        loadPreferences: vi.fn().mockResolvedValue(null),
        deleteSubscriptions: vi.fn().mockResolvedValue(undefined),
        sendNotification: vi.fn().mockResolvedValue(undefined),
        log: vi.fn(),
        ...overrides,
    } as TestDeps
}

function webhook(body: unknown, headers: Record<string, string> = { [WEBHOOK_SECRET_HEADER]: SECRET }, method = 'POST') {
    return new Request('https://project.supabase.co/functions/v1/send-push', {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
}

const insert = (record: unknown = ROW) => ({
    type: 'INSERT',
    table: 'notifications',
    schema: 'public',
    record,
    old_record: null,
})

async function run(deps: SendPushDeps, request: Request) {
    const response = await createSendPushHandler(deps)(request)
    return { response, body: (await response.json()) as Record<string, unknown> }
}

describe('send-push handler: access', () => {
    it('refuses anything but POST', async () => {
        const { response, body } = await run(makeDeps(), webhook(null, {}, 'GET'))
        expect(response.status).toBe(405)
        expect(body).toMatchObject({ error: { code: 'method_not_allowed' } })
    })

    it('refuses a missing or wrong secret and does no work', async () => {
        const wrongHeaders: Record<string, string>[] = [{}, { [WEBHOOK_SECRET_HEADER]: 'wrong' }, { [WEBHOOK_SECRET_HEADER]: '' }]
        for (const headers of wrongHeaders) {
            const deps = makeDeps()
            const { response, body } = await run(deps, webhook(insert(), headers))
            expect(response.status).toBe(401)
            expect(body).toMatchObject({ error: { code: 'unauthorized' } })
            expect(deps.loadSubscriptions).not.toHaveBeenCalled()
            expect(deps.sendNotification).not.toHaveBeenCalled()
        }
    })

    it('fails closed when the secret is not configured, even for a caller sending an empty header', async () => {
        for (const webhookSecret of [undefined, '']) {
            const headerSets: Record<string, string>[] = [{}, { [WEBHOOK_SECRET_HEADER]: '' }, { [WEBHOOK_SECRET_HEADER]: SECRET }]
            for (const headers of headerSets) {
                const deps = makeDeps({ webhookSecret })
                const { response, body } = await run(deps, webhook(insert(), headers))
                expect(response.status).toBe(500)
                expect(body).toMatchObject({ error: { code: 'not_configured' } })
                expect(deps.sendNotification).not.toHaveBeenCalled()
            }
        }
    })

    it('reports missing VAPID configuration without sending', async () => {
        const deps = makeDeps({ vapidConfigured: false })
        const { response, body } = await run(deps, webhook(insert()))
        expect(response.status).toBe(500)
        expect(body).toMatchObject({ error: { code: 'not_configured' } })
        expect(deps.sendNotification).not.toHaveBeenCalled()
    })
})

describe('send-push handler: input', () => {
    it('rejects a body that is not JSON or not an object', async () => {
        for (const raw of ['not json', '[1]', 'null', '"x"']) {
            const { response, body } = await run(makeDeps(), webhook(raw))
            expect(response.status).toBe(400)
            expect(body).toMatchObject({ error: { code: 'invalid_input' } })
        }
    })

    it('rejects an INSERT whose record is not a notifications row', async () => {
        const deps = makeDeps()
        const { response, body } = await run(deps, webhook(insert({ nonsense: true })))
        expect(response.status).toBe(400)
        expect(body).toMatchObject({ error: { code: 'invalid_input' } })
        expect(deps.loadSubscriptions).not.toHaveBeenCalled()
    })

    it.each([
        ['an UPDATE', { ...insert(), type: 'UPDATE' }],
        ['a DELETE', { ...insert(), type: 'DELETE' }],
        ['another table', { ...insert(), table: 'comments' }],
        ['another schema', { ...insert(), schema: 'private' }],
    ])('answers 200 and does nothing for %s', async (_label, payload) => {
        const deps = makeDeps()
        const { response, body } = await run(deps, webhook(payload))
        expect(response.status).toBe(200)
        expect(body).toMatchObject({ status: 'skipped', reason: 'not_a_notification_insert', sent: 0 })
        expect(deps.sendNotification).not.toHaveBeenCalled()
    })
})

describe('send-push handler: delivery', () => {
    it('sends the payload to every subscription of the notified user', async () => {
        const deps = makeDeps()
        const { response, body } = await run(deps, webhook(insert()))

        expect(response.status).toBe(200)
        expect(body).toEqual({ status: 'sent', sent: 2, pruned: 0, failed: 0, rejected: 0 })
        expect(deps.loadSubscriptions).toHaveBeenCalledWith(USER_ID)
        expect(deps.sendNotification).toHaveBeenCalledTimes(2)

        const [subscription, payload] = deps.sendNotification.mock.calls[0]
        expect(subscription).toEqual({ endpoint: SUBSCRIPTIONS[0].endpoint, keys: SUBSCRIPTIONS[0].keys })
        expect(JSON.parse(payload as string)).toEqual({
            title: 'Sam commented on your review',
            body: 'Brilliant night, the encore was unreal',
            url: '/r/abc',
            tag: 'n-1',
            type: 'new_comment',
        })
        expect(deps.deleteSubscriptions).not.toHaveBeenCalled()
    })

    it('skips quietly when the user has no subscriptions', async () => {
        const deps = makeDeps({ loadSubscriptions: vi.fn().mockResolvedValue([]) })
        const { response, body } = await run(deps, webhook(insert()))
        expect(response.status).toBe(200)
        expect(body).toMatchObject({ status: 'skipped', reason: 'no_subscriptions' })
        expect(deps.sendNotification).not.toHaveBeenCalled()
    })

    it('honours a per-type opt-out and never loads subscriptions', async () => {
        const deps = makeDeps({ loadPreferences: vi.fn().mockResolvedValue({ notify_comments: false }) })
        const { response, body } = await run(deps, webhook(insert()))
        expect(response.status).toBe(200)
        expect(body).toMatchObject({ status: 'skipped', reason: 'opted_out' })
        expect(deps.loadPreferences).toHaveBeenCalledWith(USER_ID)
        expect(deps.loadSubscriptions).not.toHaveBeenCalled()
        expect(deps.sendNotification).not.toHaveBeenCalled()
    })

    it('sends when the matching switch is on, when it is unset, or when there is no preferences row', async () => {
        for (const preferences of [{ notify_comments: true }, { notify_comments: null }, {}, null]) {
            const deps = makeDeps({ loadPreferences: vi.fn().mockResolvedValue(preferences) })
            const { body } = await run(deps, webhook(insert()))
            expect(body).toMatchObject({ status: 'sent', sent: 2 })
        }
    })

    it('only consults the switch that belongs to the notification type', async () => {
        const deps = makeDeps({ loadPreferences: vi.fn().mockResolvedValue({ notify_comments: false, notify_reactions: true }) })
        const { body } = await run(deps, webhook(insert({ ...ROW, type: 'review_reaction' })))
        expect(body).toMatchObject({ status: 'sent', sent: 2 })
    })

    it('sends types that have no switch without reading preferences', async () => {
        for (const type of ['event_reminder', 'friend_attendance']) {
            const deps = makeDeps()
            const { body } = await run(deps, webhook(insert({ ...ROW, type })))
            expect(body).toMatchObject({ status: 'sent', sent: 2 })
            expect(deps.loadPreferences).not.toHaveBeenCalled()
        }
    })

    it.each([404, 410])('prunes a subscription the push service reports gone (%i), and keeps the others', async status => {
        const sendNotification = vi.fn().mockImplementation(async (subscription: { endpoint: string }) => {
            if (subscription.endpoint === SUBSCRIPTIONS[0].endpoint) throw Object.assign(new Error('gone'), { statusCode: status })
        })
        const deps = makeDeps({ sendNotification })
        const { response, body } = await run(deps, webhook(insert()))

        expect(response.status).toBe(200)
        expect(body).toEqual({ status: 'sent', sent: 1, pruned: 1, failed: 0, rejected: 0 })
        expect(deps.deleteSubscriptions).toHaveBeenCalledTimes(1)
        expect(deps.deleteSubscriptions).toHaveBeenCalledWith(['sub-chrome'])
    })

    it.each([400, 401, 403, 413, 429, 500, 503])('does not prune on a %i, and still delivers to the rest', async status => {
        const sendNotification = vi.fn().mockImplementation(async (subscription: { endpoint: string }) => {
            if (subscription.endpoint === SUBSCRIPTIONS[0].endpoint) throw Object.assign(new Error('nope'), { statusCode: status })
        })
        const deps = makeDeps({ sendNotification })
        const { body } = await run(deps, webhook(insert()))

        expect(body).toEqual({ status: 'sent', sent: 1, pruned: 0, failed: 1, rejected: 0 })
        expect(deps.deleteSubscriptions).not.toHaveBeenCalled()
        expect(deps.log).toHaveBeenCalledWith('push send failed', expect.any(Error))
    })

    it('treats a network failure (no status code) as a failure, not a dead subscription', async () => {
        const deps = makeDeps({ sendNotification: vi.fn().mockRejectedValue(new Error('socket hang up')) })
        const { body } = await run(deps, webhook(insert()))
        expect(body).toEqual({ status: 'sent', sent: 0, pruned: 0, failed: 2, rejected: 0 })
        expect(deps.deleteSubscriptions).not.toHaveBeenCalled()
    })

    it('survives a sendNotification that throws synchronously', async () => {
        const deps = makeDeps({
            sendNotification: vi.fn().mockImplementation(() => {
                throw new Error('bad key')
            }),
        })
        const { response, body } = await run(deps, webhook(insert()))
        expect(response.status).toBe(200)
        expect(body).toMatchObject({ sent: 0, failed: 2 })
    })

    it('never contacts an endpoint that is not a known push service', async () => {
        const subscriptions: PushSubscriptionRow[] = [
            SUBSCRIPTIONS[0],
            { id: 'sub-ssrf', endpoint: 'https://169.254.169.254/latest/meta-data', keys: { p256dh: 'x', auth: 'y' } },
            { id: 'sub-evil', endpoint: 'https://evil.example/fcm.googleapis.com', keys: { p256dh: 'x', auth: 'y' } },
        ]
        const deps = makeDeps({ loadSubscriptions: vi.fn().mockResolvedValue(subscriptions) })
        const { body } = await run(deps, webhook(insert()))

        expect(body).toEqual({ status: 'sent', sent: 1, pruned: 0, failed: 0, rejected: 2 })
        expect(deps.sendNotification).toHaveBeenCalledTimes(1)
        expect(deps.sendNotification.mock.calls[0][0]).toMatchObject({ endpoint: SUBSCRIPTIONS[0].endpoint })
        expect(deps.deleteSubscriptions).not.toHaveBeenCalled()
    })

    it('still answers 200 when pruning fails, and does not count the rows as pruned', async () => {
        const deps = makeDeps({
            sendNotification: vi.fn().mockRejectedValue(Object.assign(new Error('gone'), { statusCode: 410 })),
            deleteSubscriptions: vi.fn().mockRejectedValue(new Error('db down')),
        })
        const { response, body } = await run(deps, webhook(insert()))
        expect(response.status).toBe(200)
        expect(body).toEqual({ status: 'sent', sent: 0, pruned: 0, failed: 0, rejected: 0 })
        expect(deps.log).toHaveBeenCalledWith('could not prune expired subscriptions', expect.any(Error))
    })

    it('answers 500 without sending when the database cannot be read', async () => {
        for (const overrides of [
            { loadSubscriptions: vi.fn().mockRejectedValue(new Error('db down')) },
            { loadPreferences: vi.fn().mockRejectedValue(new Error('db down')) },
        ]) {
            const deps = makeDeps(overrides)
            const { response, body } = await run(deps, webhook(insert()))
            expect(response.status).toBe(500)
            expect(body).toMatchObject({ error: { code: 'storage_error' } })
            expect(deps.sendNotification).not.toHaveBeenCalled()
        }
    })

    it('sends no raw HTML even when the row holds markup', async () => {
        const deps = makeDeps()
        await run(deps, webhook(insert({ ...ROW, title: '<b>Hi</b>', body: '<script>x()</script>ok', link: '//evil.example' })))
        const payload = JSON.parse(deps.sendNotification.mock.calls[0][1] as string)
        expect(payload).toMatchObject({ title: 'Hi', body: 'x() ok', url: FALLBACK_PATH })
        expect(JSON.stringify(payload)).not.toMatch(/[<>]/)
    })
})

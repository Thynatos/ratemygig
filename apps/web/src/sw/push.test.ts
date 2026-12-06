import { describe, expect, it } from 'vitest'
import {
    FALLBACK_BODY,
    FALLBACK_PATH,
    FALLBACK_TITLE,
    parsePushData,
    resolveClickTarget,
    safeNotificationPath,
} from './push'

const ORIGIN = 'https://ratemygig.example'

describe('safeNotificationPath', () => {
    it('keeps same-origin paths, with query and fragment', () => {
        expect(safeNotificationPath('/events/42')).toBe('/events/42')
        expect(safeNotificationPath('/r/abc?x=1#c')).toBe('/r/abc?x=1#c')
        expect(safeNotificationPath(' /notifications ')).toBe('/notifications')
    })

    it.each([
        ['a protocol-relative URL', '//evil.example/x'],
        ['a backslash trick', '/\\evil.example'],
        ['an absolute URL', 'https://evil.example/x'],
        ['a javascript: URL', 'javascript:alert(1)'],
        ['a data: URL', 'data:text/html,<b>x</b>'],
        ['a relative path', 'events/42'],
        ['an empty string', ''],
        ['a control character', '/events/\n42'],
        ['a backslash inside the path', '/events\\42'],
        ['an over-long path', `/${'a'.repeat(600)}`],
    ])('falls back for %s', (_label, value) => {
        expect(safeNotificationPath(value)).toBe(FALLBACK_PATH)
    })

    it.each([undefined, null, 42, {}, ['/x']])('falls back for a non-string (%s)', value => {
        expect(safeNotificationPath(value)).toBe(FALLBACK_PATH)
    })
})

describe('parsePushData', () => {
    it('reads the send-push payload', () => {
        expect(
            parsePushData(JSON.stringify({ title: 'New event', body: 'Gig at the Hall', url: '/events/1', tag: 'n-1' }))
        ).toEqual({ title: 'New event', body: 'Gig at the Hall', url: '/events/1', tag: 'n-1' })
    })

    it('always returns something displayable', () => {
        const fallback = {
            title: FALLBACK_TITLE,
            body: FALLBACK_BODY,
            url: FALLBACK_PATH,
            tag: undefined,
        }
        expect(parsePushData(null)).toEqual(fallback)
        expect(parsePushData(undefined)).toEqual(fallback)
        expect(parsePushData('')).toEqual(fallback)
        expect(parsePushData('not json')).toEqual(fallback)
        expect(parsePushData('null')).toEqual(fallback)
        expect(parsePushData('[1,2]')).toEqual(fallback)
        expect(parsePushData('{}')).toEqual(fallback)
    })

    it('ignores wrongly typed fields and refuses a foreign url', () => {
        expect(parsePushData(JSON.stringify({ title: 5, body: {}, url: 'https://evil.example', tag: [] }))).toEqual({
            title: FALLBACK_TITLE,
            body: FALLBACK_BODY,
            url: FALLBACK_PATH,
            tag: undefined,
        })
    })

    it('flattens whitespace and control characters, and caps lengths', () => {
        const message = parsePushData(
            JSON.stringify({ title: `  A\n\tB\u0000${'x'.repeat(500)}`, body: 'y'.repeat(900), url: '/x' })
        )
        expect(message.title).toBe(`A B ${'x'.repeat(116)}`)
        expect(message.body).toBe('y'.repeat(240))
    })
})

describe('resolveClickTarget', () => {
    it('resolves a path against the worker origin', () => {
        expect(resolveClickTarget('/events/1', ORIGIN)).toBe(`${ORIGIN}/events/1`)
    })

    it('opens /notifications for anything that is not a same-origin path', () => {
        for (const value of ['//evil.example', 'https://evil.example/x', 'javascript:alert(1)', undefined, 7]) {
            expect(resolveClickTarget(value, ORIGIN)).toBe(`${ORIGIN}${FALLBACK_PATH}`)
        }
    })
})

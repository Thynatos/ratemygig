import { describe, expect, it } from 'vitest'
import {
    derivePushToggle,
    getPushSupport,
    isIosDevice,
    isValidVapidPublicKey,
    pushBlockedMessage,
    readPushEnvironment,
    toSubscriptionRow,
    urlBase64ToUint8Array,
    type PushEnvironment,
    type PushToggleInput,
} from './push'

function toBase64Url(bytes: Uint8Array): string {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const KEY_BYTES = Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 0x04 : (i * 7 + 3) % 256))
const VAPID_KEY = toBase64Url(KEY_BYTES)

const CAPABLE: PushEnvironment = {
    hasServiceWorker: true,
    hasPushManager: true,
    hasNotification: true,
    isSecureContext: true,
}

describe('urlBase64ToUint8Array', () => {
    it('decodes a base64url VAPID key to its 65 bytes', () => {
        expect(VAPID_KEY).not.toMatch(/[+/=]/)
        expect(Array.from(urlBase64ToUint8Array(VAPID_KEY))).toEqual(Array.from(KEY_BYTES))
    })

    it('handles the url-safe alphabet and missing padding', () => {
        expect(Array.from(urlBase64ToUint8Array('-_8'))).toEqual([0xfb, 0xff])
        expect(Array.from(urlBase64ToUint8Array('AQI'))).toEqual([1, 2])
        expect(Array.from(urlBase64ToUint8Array('AQID'))).toEqual([1, 2, 3])
    })

    it('rejects anything that is not base64url', () => {
        expect(() => urlBase64ToUint8Array('not base64!')).toThrow()
        expect(() => urlBase64ToUint8Array('A')).toThrow()
    })
})

describe('isValidVapidPublicKey', () => {
    it('accepts a 65-byte uncompressed P-256 point', () => {
        expect(isValidVapidPublicKey(VAPID_KEY)).toBe(true)
        expect(isValidVapidPublicKey(`  ${VAPID_KEY}\n`)).toBe(true)
    })

    it('rejects missing, short, mis-tagged and garbage keys', () => {
        expect(isValidVapidPublicKey(undefined)).toBe(false)
        expect(isValidVapidPublicKey('')).toBe(false)
        expect(isValidVapidPublicKey('your-vapid-public-key')).toBe(false)
        expect(isValidVapidPublicKey(toBase64Url(KEY_BYTES.slice(0, 64)))).toBe(false)
        const compressed = KEY_BYTES.slice()
        compressed[0] = 0x02
        expect(isValidVapidPublicKey(toBase64Url(compressed))).toBe(false)
    })
})

describe('getPushSupport', () => {
    it('is supported with every browser capability and a valid key', () => {
        expect(getPushSupport(CAPABLE, VAPID_KEY)).toBe('supported')
    })

    it('is unsupported when any browser capability is missing', () => {
        for (const missing of Object.keys(CAPABLE) as (keyof PushEnvironment)[]) {
            expect(getPushSupport({ ...CAPABLE, [missing]: false }, VAPID_KEY)).toBe('unsupported')
        }
    })

    it('reports the browser first, then the missing key', () => {
        expect(getPushSupport({ ...CAPABLE, hasPushManager: false }, undefined)).toBe('unsupported')
        expect(getPushSupport(CAPABLE, undefined)).toBe('unconfigured')
        expect(getPushSupport(CAPABLE, 'nonsense')).toBe('unconfigured')
    })
})

describe('readPushEnvironment', () => {
    it('reads each capability from the scope', () => {
        const scope = {
            navigator: { serviceWorker: {} },
            PushManager: class {},
            Notification: class {},
            isSecureContext: true,
        }
        expect(readPushEnvironment(scope)).toEqual(CAPABLE)
    })

    it('reports a bare scope as incapable', () => {
        expect(readPushEnvironment({ navigator: {} })).toEqual({
            hasServiceWorker: false,
            hasPushManager: false,
            hasNotification: false,
            isSecureContext: false,
        })
    })
})

describe('isIosDevice', () => {
    it('spots iPhone and iPad user agents', () => {
        expect(isIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'iPhone', 5)).toBe(true)
        expect(isIosDevice('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 'iPad', 5)).toBe(true)
    })

    it('spots iPadOS posing as a Mac, but not a real Mac', () => {
        expect(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true)
        expect(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false)
    })

    it('is false for Android and desktop', () => {
        expect(isIosDevice('Mozilla/5.0 (Linux; Android 14)', 'Linux armv81', 5)).toBe(false)
        expect(isIosDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0)).toBe(false)
    })
})

describe('derivePushToggle', () => {
    const base: PushToggleInput = {
        support: 'supported',
        permission: 'default',
        workerReady: true,
        subscribed: false,
        ios: false,
        standalone: false,
    }

    it('shows an off switch for a capable browser that has not opted in', () => {
        expect(derivePushToggle(base)).toEqual({ kind: 'switch', checked: false, disabled: false })
    })

    it('shows an on switch once this device is subscribed', () => {
        expect(derivePushToggle({ ...base, permission: 'granted', subscribed: true })).toEqual({
            kind: 'switch',
            checked: true,
            disabled: false,
        })
    })

    it('disables the switch while the device state is still loading', () => {
        expect(derivePushToggle({ ...base, subscribed: undefined })).toEqual({
            kind: 'switch',
            checked: false,
            disabled: true,
        })
    })

    it('explains an unsupported browser instead of showing a switch', () => {
        const view = derivePushToggle({ ...base, support: 'unsupported' })
        expect(view).toEqual({
            kind: 'blocked',
            reason: 'unsupported',
            message: "This browser can't receive push notifications.",
        })
    })

    it('tells iPhone users in a normal tab to install the app first', () => {
        const view = derivePushToggle({ ...base, support: 'unsupported', ios: true, standalone: false })
        expect(view.kind === 'blocked' && view.message).toMatch(/Add to Home Screen/)
        const installed = derivePushToggle({ ...base, support: 'unsupported', ios: true, standalone: true })
        expect(installed.kind === 'blocked' && installed.message).toBe("This browser can't receive push notifications.")
    })

    it('explains a missing VAPID key', () => {
        const view = derivePushToggle({ ...base, support: 'unconfigured' })
        expect(view.kind === 'blocked' && view.reason).toBe('unconfigured')
        expect(view.kind === 'blocked' && view.message).toMatch(/aren't switched on/)
    })

    it('explains blocked permission, even for a device that was subscribed', () => {
        for (const subscribed of [false, true, undefined]) {
            const view = derivePushToggle({ ...base, permission: 'denied', subscribed })
            expect(view.kind === 'blocked' && view.reason).toBe('denied')
            expect(view.kind === 'blocked' && view.message).toMatch(/site settings/)
        }
    })

    it('explains a page with no service worker', () => {
        const view = derivePushToggle({ ...base, workerReady: false })
        expect(view.kind === 'blocked' && view.reason).toBe('not-ready')
    })

    it('puts browser support ahead of every other reason', () => {
        const view = derivePushToggle({ ...base, support: 'unsupported', permission: 'denied', workerReady: false })
        expect(view.kind === 'blocked' && view.reason).toBe('unsupported')
    })

    it('has a message for every reason', () => {
        for (const reason of ['unsupported', 'unconfigured', 'denied', 'not-ready'] as const) {
            expect(pushBlockedMessage(reason, false, false).length).toBeGreaterThan(10)
        }
    })
})

describe('toSubscriptionRow', () => {
    const subscription = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        expirationTime: null,
        keys: { p256dh: 'BPublicKey', auth: 'authSecret' },
    }

    it('maps a browser subscription to a row for the user', () => {
        expect(toSubscriptionRow('user-1', subscription)).toEqual({
            user_id: 'user-1',
            endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
            keys: { p256dh: 'BPublicKey', auth: 'authSecret' },
        })
    })

    it('rejects a plain-http endpoint, a missing key and a non-object', () => {
        expect(() => toSubscriptionRow('user-1', { ...subscription, endpoint: 'http://push.example/abc' })).toThrow()
        expect(() => toSubscriptionRow('user-1', { ...subscription, endpoint: 'not a url' })).toThrow()
        expect(() => toSubscriptionRow('user-1', { ...subscription, keys: { p256dh: 'x' } })).toThrow()
        expect(() => toSubscriptionRow('user-1', { endpoint: subscription.endpoint })).toThrow()
        expect(() => toSubscriptionRow('user-1', null)).toThrow()
    })

    it('rejects an endpoint over the 2048-character limit', () => {
        expect(() =>
            toSubscriptionRow('user-1', { ...subscription, endpoint: `https://push.example/${'a'.repeat(2100)}` })
        ).toThrow()
    })
})

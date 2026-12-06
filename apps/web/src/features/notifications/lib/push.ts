import { pushSubscriptionSchema } from '@/shared/validation/schemas'

// The pure half of the push opt-in: what the browser can do, what the toggle
// should show, and how a subscription becomes a row. Nothing here touches the
// DOM or the network, so every branch is unit-tested.

export type PushSupport = 'supported' | 'unsupported' | 'unconfigured'

export interface PushEnvironment {
    hasServiceWorker: boolean
    hasPushManager: boolean
    hasNotification: boolean
    isSecureContext: boolean
}

export function readPushEnvironment(
    scope: {
        navigator?: object
        isSecureContext?: boolean
    } & object = globalThis
): PushEnvironment {
    return {
        hasServiceWorker: scope.navigator !== undefined && 'serviceWorker' in scope.navigator,
        hasPushManager: 'PushManager' in scope,
        hasNotification: 'Notification' in scope,
        isSecureContext: scope.isSecureContext === true,
    }
}

// 65 bytes: the uncompressed P-256 point a VAPID public key is made of (0x04 + X + Y).
const VAPID_PUBLIC_KEY_BYTES = 65

/** Decodes a base64url string (the VAPID public key) into the bytes `applicationServerKey` needs. */
export function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
    const base64 = value.trim().replace(/-/g, '+').replace(/_/g, '/')
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 === 1) {
        throw new Error('Not a base64url string')
    }
    const raw = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
    const bytes = new Uint8Array(new ArrayBuffer(raw.length))
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
    return bytes
}

export function isValidVapidPublicKey(value: string | undefined): value is string {
    if (!value) return false
    try {
        const bytes = urlBase64ToUint8Array(value)
        return bytes.length === VAPID_PUBLIC_KEY_BYTES && bytes[0] === 0x04
    } catch {
        return false
    }
}

export function getPushSupport(environment: PushEnvironment, vapidPublicKey: string | undefined): PushSupport {
    const browserCanPush =
        environment.isSecureContext &&
        environment.hasServiceWorker &&
        environment.hasPushManager &&
        environment.hasNotification
    if (!browserCanPush) return 'unsupported'
    return isValidVapidPublicKey(vapidPublicKey) ? 'supported' : 'unconfigured'
}

export function isIosDevice(userAgent: string, platform: string, maxTouchPoints: number): boolean {
    if (/iPad|iPhone|iPod/.test(userAgent)) return true
    // iPadOS reports itself as a Mac with a touch screen.
    return platform === 'MacIntel' && maxTouchPoints > 1
}

export type PushPermission = 'default' | 'granted' | 'denied'
export type PushBlockedReason = 'unsupported' | 'unconfigured' | 'denied' | 'not-ready'

export interface PushToggleInput {
    support: PushSupport
    permission: PushPermission
    /** False when no service worker is registered (dev server, or a first visit still installing it). */
    workerReady: boolean
    /** Undefined while the browser and the table are still being asked. */
    subscribed: boolean | undefined
    ios: boolean
    standalone: boolean
}

export type PushToggleView =
    | { kind: 'blocked'; reason: PushBlockedReason; message: string }
    | { kind: 'switch'; checked: boolean; disabled: boolean }

export function pushBlockedMessage(reason: PushBlockedReason, ios: boolean, standalone: boolean): string {
    switch (reason) {
        case 'unsupported':
            return ios && !standalone
                ? 'On iPhone and iPad, push works from the installed app. Tap Share, choose Add to Home Screen, then open ratemygig from your home screen and turn this on there.'
                : "This browser can't receive push notifications."
        case 'unconfigured':
            return "Push notifications aren't switched on for ratemygig yet."
        case 'denied':
            return "Notifications are blocked for this site. Allow them in your browser's site settings, then come back to turn this on."
        case 'not-ready':
            return "Push isn't ready on this page yet. Reload it and this will appear."
    }
}

/** The state of "Push notifications on this device": a switch, or the honest reason there isn't one. */
export function derivePushToggle(input: PushToggleInput): PushToggleView {
    const blocked = (reason: PushBlockedReason): PushToggleView => ({
        kind: 'blocked',
        reason,
        message: pushBlockedMessage(reason, input.ios, input.standalone),
    })

    if (input.support === 'unsupported') return blocked('unsupported')
    if (input.support === 'unconfigured') return blocked('unconfigured')
    if (input.permission === 'denied') return blocked('denied')
    if (!input.workerReady) return blocked('not-ready')
    return {
        kind: 'switch',
        checked: input.subscribed === true,
        disabled: input.subscribed === undefined,
    }
}

export interface PushSubscriptionRow {
    user_id: string
    endpoint: string
    keys: { p256dh: string; auth: string }
}

/** Validates a browser subscription and shapes it as a `push_subscriptions` row. Throws a ZodError when malformed. */
export function toSubscriptionRow(userId: string, subscription: unknown): PushSubscriptionRow {
    const { endpoint, keys } = pushSubscriptionSchema.parse(subscription)
    return { user_id: userId, endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }
}

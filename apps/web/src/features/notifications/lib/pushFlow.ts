import { urlBase64ToUint8Array, type PushPermission } from './push'

// Turning push on and off, with every browser and database call injected so the
// order of the steps (and what is undone when one fails) is unit-tested.

export interface PushSubscriptionHandle {
    endpoint: string
    toJSON(): unknown
    unsubscribe(): Promise<boolean>
}

export interface PushRegistration {
    pushManager: {
        getSubscription(): Promise<PushSubscriptionHandle | null>
        subscribe(options: {
            userVisibleOnly: true
            applicationServerKey: Uint8Array<ArrayBuffer>
        }): Promise<PushSubscriptionHandle>
    }
}

export interface EnablePushDeps {
    vapidPublicKey: string
    permission: () => PushPermission
    requestPermission: () => Promise<PushPermission>
    getRegistration: () => Promise<PushRegistration | undefined>
    saveSubscription: (subscription: unknown) => Promise<void>
}

export interface DisablePushDeps {
    getRegistration: () => Promise<PushRegistration | undefined>
    removeSubscription: (endpoint: string) => Promise<void>
}

export type PushFlowErrorCode = 'denied' | 'dismissed' | 'not-ready'

export class PushFlowError extends Error {
    readonly code: PushFlowErrorCode

    constructor(code: PushFlowErrorCode) {
        super(
            code === 'denied'
                ? 'Notifications are blocked for this site'
                : code === 'dismissed'
                  ? 'The permission prompt was closed without an answer'
                  : 'No service worker is running'
        )
        this.name = 'PushFlowError'
        this.code = code
    }
}

export async function enablePush(deps: EnablePushDeps): Promise<void> {
    let permission = deps.permission()
    if (permission === 'default') permission = await deps.requestPermission()
    if (permission === 'denied') throw new PushFlowError('denied')
    if (permission !== 'granted') throw new PushFlowError('dismissed')

    const registration = await deps.getRegistration()
    if (!registration) throw new PushFlowError('not-ready')

    // A subscription this account has no row for belongs to someone else on a
    // shared browser (or a row that was pruned). Starting fresh gives a new
    // endpoint, so two accounts never share one.
    const existing = await registration.pushManager.getSubscription()
    if (existing) await existing.unsubscribe()

    const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(deps.vapidPublicKey),
    })

    try {
        await deps.saveSubscription(subscription.toJSON())
    } catch (error) {
        // Never leave the browser subscribed to something the server cannot see.
        await subscription.unsubscribe().catch(() => undefined)
        throw error
    }
}

export async function disablePush(deps: DisablePushDeps): Promise<void> {
    const registration = await deps.getRegistration()
    const subscription = registration ? await registration.pushManager.getSubscription() : null
    if (!subscription) return

    // The row goes first: if that fails the device stays opted in and the user
    // sees the error; once it succeeds, a failed unsubscribe is harmless because
    // the server no longer has anywhere to send.
    await deps.removeSubscription(subscription.endpoint)
    await subscription.unsubscribe().catch(() => undefined)
}

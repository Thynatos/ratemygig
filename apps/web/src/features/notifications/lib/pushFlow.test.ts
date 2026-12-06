import { describe, expect, it, vi } from 'vitest'
import {
    PushFlowError,
    disablePush,
    enablePush,
    type EnablePushDeps,
    type PushRegistration,
    type PushSubscriptionHandle,
} from './pushFlow'

const KEY_BYTES = Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 0x04 : i))
const VAPID_KEY = btoa(String.fromCharCode(...KEY_BYTES)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

function handle(endpoint: string, unsubscribe = vi.fn().mockResolvedValue(true)): PushSubscriptionHandle {
    return {
        endpoint,
        toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe,
    }
}

function setup(options: { existing?: PushSubscriptionHandle | null; permission?: 'default' | 'granted' | 'denied' } = {}) {
    const created = handle('https://push.example/new')
    const subscribe = vi.fn().mockResolvedValue(created)
    const getSubscription = vi.fn().mockResolvedValue(options.existing ?? null)
    const registration: PushRegistration = { pushManager: { getSubscription, subscribe } }
    const requestPermission = vi.fn().mockResolvedValue('granted')
    const deps: EnablePushDeps = {
        vapidPublicKey: VAPID_KEY,
        permission: vi.fn().mockReturnValue(options.permission ?? 'granted'),
        requestPermission,
        getRegistration: vi.fn().mockResolvedValue(registration),
        saveSubscription: vi.fn().mockResolvedValue(undefined),
    }
    return { deps, registration, subscribe, getSubscription, requestPermission, created }
}

describe('enablePush', () => {
    it('subscribes with the VAPID key and saves the subscription', async () => {
        const { deps, subscribe } = setup()
        await enablePush(deps)

        expect(subscribe).toHaveBeenCalledTimes(1)
        const options = subscribe.mock.calls[0][0]
        expect(options.userVisibleOnly).toBe(true)
        expect(Array.from(options.applicationServerKey as Uint8Array)).toEqual(Array.from(KEY_BYTES))
        expect(deps.saveSubscription).toHaveBeenCalledWith({
            endpoint: 'https://push.example/new',
            keys: { p256dh: 'p', auth: 'a' },
        })
    })

    it('asks for permission first when it has not been decided', async () => {
        const { deps, requestPermission, subscribe } = setup({ permission: 'default' })
        await enablePush(deps)
        expect(requestPermission).toHaveBeenCalledTimes(1)
        expect(subscribe).toHaveBeenCalledTimes(1)
    })

    it('does not prompt again when permission is already granted', async () => {
        const { deps, requestPermission } = setup({ permission: 'granted' })
        await enablePush(deps)
        expect(requestPermission).not.toHaveBeenCalled()
    })

    it('stops with "denied" when notifications are blocked, touching nothing', async () => {
        const { deps, requestPermission, subscribe } = setup({ permission: 'denied' })
        await expect(enablePush(deps)).rejects.toMatchObject({ name: 'PushFlowError', code: 'denied' })
        expect(requestPermission).not.toHaveBeenCalled()
        expect(deps.getRegistration).not.toHaveBeenCalled()
        expect(subscribe).not.toHaveBeenCalled()
        expect(deps.saveSubscription).not.toHaveBeenCalled()
    })

    it('stops with "denied" when the user refuses the prompt', async () => {
        const { deps, requestPermission, subscribe } = setup({ permission: 'default' })
        requestPermission.mockResolvedValue('denied')
        await expect(enablePush(deps)).rejects.toMatchObject({ code: 'denied' })
        expect(subscribe).not.toHaveBeenCalled()
    })

    it('stops with "dismissed" when the prompt is closed without an answer', async () => {
        const { deps, requestPermission, subscribe } = setup({ permission: 'default' })
        requestPermission.mockResolvedValue('default')
        await expect(enablePush(deps)).rejects.toMatchObject({ code: 'dismissed' })
        expect(subscribe).not.toHaveBeenCalled()
    })

    it('stops with "not-ready" when no service worker is registered', async () => {
        const { deps, subscribe } = setup()
        vi.mocked(deps.getRegistration).mockResolvedValue(undefined)
        const error = await enablePush(deps).catch((e: unknown) => e)
        expect(error).toBeInstanceOf(PushFlowError)
        expect(error).toMatchObject({ code: 'not-ready' })
        expect(subscribe).not.toHaveBeenCalled()
    })

    it("drops a subscription it holds no row for before subscribing again, so two accounts never share an endpoint", async () => {
        const unsubscribeOld = vi.fn().mockResolvedValue(true)
        const { deps, subscribe } = setup({ existing: handle('https://push.example/old', unsubscribeOld) })
        await enablePush(deps)
        expect(unsubscribeOld).toHaveBeenCalledTimes(1)
        expect(unsubscribeOld.mock.invocationCallOrder[0]).toBeLessThan(subscribe.mock.invocationCallOrder[0])
        expect(deps.saveSubscription).toHaveBeenCalledWith(
            expect.objectContaining({ endpoint: 'https://push.example/new' })
        )
    })

    it('undoes the browser subscription when saving it fails, and reports the failure', async () => {
        const { deps, created } = setup()
        const failure = new Error('rls')
        vi.mocked(deps.saveSubscription).mockRejectedValue(failure)
        await expect(enablePush(deps)).rejects.toBe(failure)
        expect(created.unsubscribe).toHaveBeenCalledTimes(1)
    })

    it('still reports the save failure when the undo itself fails', async () => {
        const { deps, created } = setup()
        const failure = new Error('rls')
        vi.mocked(deps.saveSubscription).mockRejectedValue(failure)
        vi.mocked(created.unsubscribe).mockRejectedValue(new Error('gone'))
        await expect(enablePush(deps)).rejects.toBe(failure)
    })
})

describe('disablePush', () => {
    function disableSetup(subscription: PushSubscriptionHandle | null) {
        const registration: PushRegistration = {
            pushManager: { getSubscription: vi.fn().mockResolvedValue(subscription), subscribe: vi.fn() },
        }
        return {
            getRegistration: vi.fn().mockResolvedValue(registration),
            removeSubscription: vi.fn().mockResolvedValue(undefined),
        }
    }

    it('deletes the row, then unsubscribes the browser', async () => {
        const subscription = handle('https://push.example/mine')
        const deps = disableSetup(subscription)
        await disablePush(deps)

        expect(deps.removeSubscription).toHaveBeenCalledWith('https://push.example/mine')
        expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
        expect(deps.removeSubscription.mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(subscription.unsubscribe).mock.invocationCallOrder[0]
        )
    })

    it('keeps the browser subscribed and reports the error when the row cannot be deleted', async () => {
        const subscription = handle('https://push.example/mine')
        const deps = disableSetup(subscription)
        const failure = new Error('offline')
        deps.removeSubscription.mockRejectedValue(failure)

        await expect(disablePush(deps)).rejects.toBe(failure)
        expect(subscription.unsubscribe).not.toHaveBeenCalled()
    })

    it('treats a failed unsubscribe as done once the row is gone', async () => {
        const subscription = handle('https://push.example/mine', vi.fn().mockRejectedValue(new Error('x')))
        const deps = disableSetup(subscription)
        await expect(disablePush(deps)).resolves.toBeUndefined()
    })

    it('does nothing when this browser has no subscription or no worker', async () => {
        const none = disableSetup(null)
        await disablePush(none)
        expect(none.removeSubscription).not.toHaveBeenCalled()

        const deps = { getRegistration: vi.fn().mockResolvedValue(undefined), removeSubscription: vi.fn() }
        await disablePush(deps)
        expect(deps.removeSubscription).not.toHaveBeenCalled()
    })
})

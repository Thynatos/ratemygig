import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { releasePushOnSignOut } from './pushDevice'

const db = vi.hoisted(() => {
    const state = {
        result: Promise.resolve({ error: null as { message: string } | null }),
        deletes: [] as Record<string, unknown>[],
        calls: 0,
    }
    const from = () => ({
        delete: () => {
            state.calls += 1
            const filters: Record<string, unknown> = {}
            const builder: Record<string, unknown> = {
                eq: (column: string, value: unknown) => {
                    filters[column] = value
                    return builder
                },
                then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
                    state.deletes.push({ ...filters })
                    return state.result.then(resolve, reject)
                },
            }
            return builder
        },
    })
    return { state, from }
})

vi.mock('@/shared/lib/supabase', () => ({ supabase: { from: db.from } }))

function installWorker(subscription: { endpoint: string; unsubscribe: ReturnType<typeof vi.fn> } | null) {
    const registration = {
        pushManager: {
            getSubscription: () => Promise.resolve(subscription && { ...subscription, toJSON: () => ({}) }),
            subscribe: vi.fn(),
        },
    }
    Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
            getRegistration: () => Promise.resolve(registration),
            ready: Promise.resolve(registration),
        },
    })
}

beforeEach(() => {
    db.state.result = Promise.resolve({ error: null })
    db.state.deletes.length = 0
    db.state.calls = 0
})

afterEach(() => {
    vi.useRealTimers()
    Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('releasePushOnSignOut', () => {
    it('does nothing without a signed-in user', async () => {
        installWorker({ endpoint: 'https://push.example/a', unsubscribe: vi.fn() })
        await expect(releasePushOnSignOut(undefined)).resolves.toBeUndefined()
        expect(db.state.calls).toBe(0)
    })

    it('does nothing where the browser has no service worker (jsdom)', async () => {
        await expect(releasePushOnSignOut('user-1')).resolves.toBeUndefined()
        expect(db.state.calls).toBe(0)
    })

    it("deletes this browser's row for the user, then unsubscribes", async () => {
        const unsubscribe = vi.fn().mockResolvedValue(true)
        installWorker({ endpoint: 'https://push.example/a', unsubscribe })

        await releasePushOnSignOut('user-1')

        expect(db.state.deletes).toEqual([{ user_id: 'user-1', endpoint: 'https://push.example/a' }])
        expect(unsubscribe).toHaveBeenCalledTimes(1)
    })

    it('swallows a failure so signing out always goes ahead, leaving the browser subscribed', async () => {
        const unsubscribe = vi.fn().mockResolvedValue(true)
        installWorker({ endpoint: 'https://push.example/a', unsubscribe })
        db.state.result = Promise.resolve({ error: { message: 'JWT expired' } })

        await expect(releasePushOnSignOut('user-1')).resolves.toBeUndefined()
        expect(unsubscribe).not.toHaveBeenCalled()
    })

    it('gives up after three seconds when the delete hangs', async () => {
        vi.useFakeTimers()
        installWorker({ endpoint: 'https://push.example/a', unsubscribe: vi.fn() })
        db.state.result = new Promise(() => undefined)

        let settled = false
        const pending = releasePushOnSignOut('user-1').then(() => {
            settled = true
        })

        await vi.advanceTimersByTimeAsync(2900)
        expect(settled).toBe(false)
        await vi.advanceTimersByTimeAsync(200)
        await pending
        expect(settled).toBe(true)
    })

    it('does nothing when this browser has no subscription', async () => {
        installWorker(null)
        await releasePushOnSignOut('user-1')
        expect(db.state.calls).toBe(0)
    })
})

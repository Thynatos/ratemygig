import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { usePushToggle } from './push'

const db = vi.hoisted(() => {
    const state = { row: null as { id: string } | null, error: null as { message: string } | null }
    const calls = {
        select: [] as unknown[],
        upsert: [] as unknown[],
        delete: [] as unknown[],
    }
    const query = (kind: 'select' | 'delete') => {
        const filters: Record<string, unknown> = {}
        const builder: Record<string, unknown> = {
            eq: (column: string, value: unknown) => {
                filters[column] = value
                return builder
            },
            maybeSingle: () => {
                calls.select.push({ ...filters })
                return Promise.resolve({ data: state.row, error: state.error })
            },
            then: (resolve: (value: unknown) => unknown) => {
                calls[kind].push({ ...filters })
                return Promise.resolve({ error: state.error }).then(resolve)
            },
        }
        return builder
    }
    const from = () => ({
        select: () => query('select'),
        delete: () => query('delete'),
        upsert: (...args: unknown[]) => {
            calls.upsert.push(args)
            return Promise.resolve({ error: state.error })
        },
    })
    return { state, calls, from }
})

vi.mock('@/shared/lib/supabase', () => ({ supabase: { from: db.from } }))
vi.mock('@/features/auth/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }))
vi.mock('@/shared/lib/throttle', () => ({ createRateLimiter: () => ({ allow: () => true, reset: () => undefined }) }))

const KEY_BYTES = Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 0x04 : i))
const VAPID_KEY = btoa(String.fromCharCode(...KEY_BYTES)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

function wrapper({ children }: { children: ReactNode }) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

interface FakeBrowser {
    subscription: { endpoint: string; toJSON: () => unknown; unsubscribe: ReturnType<typeof vi.fn> } | null
    subscribe: ReturnType<typeof vi.fn>
    permission: 'default' | 'granted' | 'denied'
    requestPermission: ReturnType<typeof vi.fn>
    hasWorker: boolean
}

const globals = globalThis as unknown as Record<string, unknown>
const createdGlobals: string[] = []

function setGlobal(name: string, value: unknown, target: object = globalThis) {
    Object.defineProperty(target, name, { value, configurable: true, writable: true })
    if (target === globalThis) createdGlobals.push(name)
}

function installBrowser(overrides: Partial<FakeBrowser> = {}): FakeBrowser {
    const browser: FakeBrowser = {
        subscription: null,
        subscribe: vi.fn(),
        permission: 'default',
        requestPermission: vi.fn().mockResolvedValue('granted'),
        hasWorker: true,
        ...overrides,
    }
    const registration = {
        pushManager: {
            getSubscription: () => Promise.resolve(browser.subscription),
            subscribe: browser.subscribe,
        },
    }
    setGlobal('isSecureContext', true)
    setGlobal('PushManager', class {})
    setGlobal('Notification', {
        get permission() {
            return browser.permission
        },
        requestPermission: browser.requestPermission,
    })
    Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
            getRegistration: () => Promise.resolve(browser.hasWorker ? registration : undefined),
            ready: Promise.resolve(registration),
        },
    })
    return browser
}

function fakeSubscription(endpoint: string) {
    return {
        endpoint,
        toJSON: () => ({ endpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-secret' } }),
        unsubscribe: vi.fn().mockResolvedValue(true),
    }
}

beforeEach(() => {
    db.state.row = null
    db.state.error = null
    db.calls.select.length = 0
    db.calls.upsert.length = 0
    db.calls.delete.length = 0
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', VAPID_KEY)
    vi.mocked(window.matchMedia).mockImplementation(
        query => ({ matches: false, media: query }) as unknown as MediaQueryList
    )
})

afterEach(() => {
    vi.unstubAllEnvs()
    for (const name of createdGlobals.splice(0)) delete globals[name]
    Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('usePushToggle', () => {
    it('is blocked as unsupported where the browser has no Push API (jsdom)', () => {
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        expect(result.current.view).toMatchObject({ kind: 'blocked', reason: 'unsupported' })
    })

    it('is blocked as unconfigured when no VAPID key is set', () => {
        installBrowser()
        vi.stubEnv('VITE_VAPID_PUBLIC_KEY', '')
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        expect(result.current.view).toMatchObject({ kind: 'blocked', reason: 'unconfigured' })
    })

    it('is blocked as denied when notifications are blocked', () => {
        installBrowser({ permission: 'denied' })
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        expect(result.current.view).toMatchObject({ kind: 'blocked', reason: 'denied' })
    })

    it('is blocked as not-ready when no service worker is registered', async () => {
        installBrowser({ hasWorker: false })
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        await waitFor(() => expect(result.current.view).toMatchObject({ kind: 'blocked', reason: 'not-ready' }))
    })

    it('shows an off switch when this browser has no subscription', async () => {
        installBrowser()
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        expect(result.current.view).toEqual({ kind: 'switch', checked: false, disabled: true })
        await waitFor(() => expect(result.current.view).toEqual({ kind: 'switch', checked: false, disabled: false }))
        expect(db.calls.select).toHaveLength(0)
    })

    it('shows an on switch only when the browser subscription AND this account\'s row exist', async () => {
        installBrowser({ permission: 'granted', subscription: fakeSubscription('https://push.example/mine') })
        db.state.row = { id: 'row-1' }
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        await waitFor(() => expect(result.current.view).toEqual({ kind: 'switch', checked: true, disabled: false }))
        expect(db.calls.select).toEqual([{ user_id: 'user-1', endpoint: 'https://push.example/mine' }])
    })

    it('shows off when the browser is subscribed but this account has no row (another account\'s subscription)', async () => {
        installBrowser({ permission: 'granted', subscription: fakeSubscription('https://push.example/theirs') })
        db.state.row = null
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        await waitFor(() => expect(result.current.view).toEqual({ kind: 'switch', checked: false, disabled: false }))
    })

    it('turns push on: subscribes with the key and upserts this account\'s row', async () => {
        const browser = installBrowser()
        browser.subscribe.mockResolvedValue(fakeSubscription('https://fcm.googleapis.com/fcm/send/new'))
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        await waitFor(() => expect(result.current.view).toMatchObject({ kind: 'switch', disabled: false }))

        browser.permission = 'granted'
        await act(async () => {
            result.current.turnOn()
        })

        await waitFor(() => expect(db.calls.upsert).toHaveLength(1))
        expect(db.calls.upsert[0]).toEqual([
            {
                user_id: 'user-1',
                endpoint: 'https://fcm.googleapis.com/fcm/send/new',
                keys: { p256dh: 'p256dh-key', auth: 'auth-secret' },
            },
            { onConflict: 'user_id,endpoint' },
        ])
        expect(browser.subscribe.mock.calls[0][0]).toMatchObject({ userVisibleOnly: true })
        expect(result.current.failed).toBe(false)
    })

    it('reports a failure and unsubscribes when the row cannot be saved', async () => {
        const created = fakeSubscription('https://fcm.googleapis.com/fcm/send/new')
        const browser = installBrowser({ permission: 'granted' })
        browser.subscribe.mockResolvedValue(created)
        db.state.error = { message: 'permission denied for table push_subscriptions' }
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        await waitFor(() => expect(result.current.view).toMatchObject({ kind: 'switch' }))

        await act(async () => {
            result.current.turnOn()
        })

        await waitFor(() => expect(result.current.failed).toBe(true))
        expect(created.unsubscribe).toHaveBeenCalledTimes(1)
    })

    it('does not report a failure when the permission prompt is closed', async () => {
        const browser = installBrowser()
        browser.requestPermission.mockResolvedValue('default')
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        await waitFor(() => expect(result.current.view).toMatchObject({ kind: 'switch', disabled: false }))

        await act(async () => {
            result.current.turnOn()
        })

        await waitFor(() => expect(browser.requestPermission).toHaveBeenCalled())
        expect(result.current.failed).toBe(false)
        expect(browser.subscribe).not.toHaveBeenCalled()
    })

    it('turns push off: deletes this browser\'s row, then unsubscribes', async () => {
        const subscription = fakeSubscription('https://push.example/mine')
        installBrowser({ permission: 'granted', subscription })
        db.state.row = { id: 'row-1' }
        const { result } = renderHook(() => usePushToggle(), { wrapper })
        await waitFor(() => expect(result.current.view).toEqual({ kind: 'switch', checked: true, disabled: false }))

        await act(async () => {
            result.current.turnOff()
        })

        await waitFor(() => expect(subscription.unsubscribe).toHaveBeenCalledTimes(1))
        expect(db.calls.delete).toEqual([{ user_id: 'user-1', endpoint: 'https://push.example/mine' }])
    })
})

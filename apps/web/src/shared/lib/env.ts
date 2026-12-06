// Environment configuration with validation

export type EventsProviderMode = 'mock' | 'ticketmaster' | 'all'

interface Env {
    SUPABASE_URL: string
    SUPABASE_ANON_KEY: string
    EVENTS_PROVIDER: EventsProviderMode
    TICKETMASTER_API_KEY?: string
    SENTRY_DSN: string
    SENTRY_ENVIRONMENT: string
    SENTRY_RELEASE: string | null
}

/**
 * Which events the app shows. An explicit `VITE_EVENTS_PROVIDER` always wins. Left unset, a
 * production build that has Supabase credentials shows the real data (`all`): an unset variable
 * there is an oversight, and the alternative is an empty Discover over the demo catalogue's
 * long-past dates. Everything else (local dev, CI, a build with no Supabase) stays on `mock`.
 */
export function resolveEventsProvider(
    raw: string | undefined,
    context: { isProduction: boolean; hasSupabase: boolean }
): EventsProviderMode {
    const value = raw?.trim().toLowerCase()
    if (value === 'ticketmaster') return 'ticketmaster'
    if (value === 'all') return 'all'
    if (value === 'mock') return 'mock'
    return context.isProduction && context.hasSupabase ? 'all' : 'mock'
}

function getEnv(): Env {
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string
    const eventsProvider = resolveEventsProvider(import.meta.env.VITE_EVENTS_PROVIDER as string | undefined, {
        isProduction: Boolean(import.meta.env.PROD),
        hasSupabase: Boolean(supabaseUrl && supabaseAnonKey),
    })
    const ticketmasterApiKey = import.meta.env.VITE_TICKETMASTER_API_KEY as string | undefined

    if (import.meta.env.PROD) {
        if (!supabaseUrl || !supabaseAnonKey) {
            console.warn('Supabase credentials not configured. Auth features will be disabled.')
        }
    }

    return {
        SUPABASE_URL: supabaseUrl || 'http://localhost:54321',
        SUPABASE_ANON_KEY: supabaseAnonKey || 'mock-anon-key',
        EVENTS_PROVIDER: eventsProvider,
        TICKETMASTER_API_KEY: ticketmasterApiKey,
        // Sentry is optional: monitoring.ts no-ops when the DSN is absent, so
        // local dev and CI stay silent.
        SENTRY_DSN: (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim() || '',
        SENTRY_ENVIRONMENT:
            ((import.meta.env.VITE_SENTRY_ENVIRONMENT as string | undefined)?.trim() ||
                (import.meta.env.PROD ? 'production' : 'development')),
        SENTRY_RELEASE: (import.meta.env.VITE_SENTRY_RELEASE as string | undefined)?.trim() || null,
    }
}

export const env = getEnv()

/** True when real Supabase credentials are set (not placeholder dev defaults). */
export function isSupabaseConfigured(): boolean {
    const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
    const key = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim()
    if (!url || !key) return false
    if (key === 'mock-anon-key' || key === 'your-anon-key-here') return false
    if (url.includes('your-project.supabase.co')) return false
    return true
}

export const isProduction = import.meta.env.PROD
export const isDevelopment = import.meta.env.DEV

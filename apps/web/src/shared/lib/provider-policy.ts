import { env, type EventsProviderMode } from './env'

export type DatabaseProviderFilter = 'mock' | 'ticketmaster' | null

export interface ProviderPolicy {
    mode: EventsProviderMode
    dbProviderFilter: DatabaseProviderFilter
    allowsMockFallback: boolean
    allowsTicketmasterLive: boolean
}

export function isMockMode(mode: EventsProviderMode = env.EVENTS_PROVIDER): boolean {
    return mode === 'mock'
}

export function isTicketmasterMode(mode: EventsProviderMode = env.EVENTS_PROVIDER): boolean {
    return mode === 'ticketmaster'
}

export function isAllMode(mode: EventsProviderMode = env.EVENTS_PROVIDER): boolean {
    return mode === 'all'
}

export function getDatabaseProviderFilter(
    mode: EventsProviderMode = env.EVENTS_PROVIDER
): DatabaseProviderFilter {
    if (mode === 'all') return null
    return mode
}

/**
 * Whether the bundled demo catalogue may stand in for missing data. `mock` mode is the demo, so
 * yes. `all` mode only falls back when there is no database to ask: once Supabase is configured an
 * empty answer is the answer, otherwise a search for a famous act (or the Past tab after the seed
 * rows are cleaned up) would resurrect fictional gigs whose detail pages don't exist.
 */
export function allowsMockFallback(
    mode: EventsProviderMode = env.EVENTS_PROVIDER,
    supabaseConfigured = false
): boolean {
    if (mode === 'mock') return true
    if (mode === 'all') return !supabaseConfigured
    return false
}

export function allowsTicketmasterLive(mode: EventsProviderMode = env.EVENTS_PROVIDER): boolean {
    return mode !== 'mock'
}

export function getProviderPolicy(mode: EventsProviderMode = env.EVENTS_PROVIDER): ProviderPolicy {
    return {
        mode,
        dbProviderFilter: getDatabaseProviderFilter(mode),
        allowsMockFallback: allowsMockFallback(mode),
        allowsTicketmasterLive: allowsTicketmasterLive(mode),
    }
}

export function getProviderModeLabel(mode: EventsProviderMode = env.EVENTS_PROVIDER): string {
    if (mode === 'ticketmaster') return 'Ticketmaster'
    if (mode === 'all') return 'all providers'
    return 'mock provider'
}

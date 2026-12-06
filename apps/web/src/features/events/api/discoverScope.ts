import type { EventFilters } from '@core/index'

/** Which side of today the Discover board is showing. */
export type DiscoverScope = 'upcoming' | 'past'

/** `?when=past` is the only non-default value; anything else reads as upcoming. */
export function parseDiscoverScope(value: string | null): DiscoverScope {
    return value === 'past' ? 'past' : 'upcoming'
}

/**
 * The date filters for a scope: upcoming is everything that hasn't started, past everything
 * that has. The boundary is "now" rounded down to the hour, so the query (and its cache key)
 * holds still between renders instead of changing every millisecond. Upcoming runs soonest
 * first; past runs latest first, because the gig you want to log is usually the most recent.
 */
export function scopeFilters(scope: DiscoverScope, now: Date = new Date()): Pick<EventFilters, 'from' | 'to' | 'order'> {
    const hour = new Date(now)
    hour.setMinutes(0, 0, 0)
    const boundary = hour.toISOString()

    // `from` and `to` are both inclusive, so past stops a millisecond short: a gig that starts
    // exactly on the hour belongs to one list only.
    const lastPastInstant = new Date(hour.getTime() - 1).toISOString()

    return scope === 'past' ? { to: lastPastInstant, order: 'desc' } : { from: boundary, order: 'asc' }
}

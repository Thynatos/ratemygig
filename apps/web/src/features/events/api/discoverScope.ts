import type { EventFilters } from '@core/index'

/** Which side of today the Discover board is showing. */
export type DiscoverScope = 'upcoming' | 'past'

/** `?when=past` is the only non-default value; anything else reads as upcoming. */
export function parseDiscoverScope(value: string | null): DiscoverScope {
    return value === 'past' ? 'past' : 'upcoming'
}

/**
 * The date filters for a scope. "Today" starts at local midnight, so a gig tonight still
 * counts as upcoming while it is on. Upcoming runs soonest first; past runs latest first,
 * because the gig you want to log is usually the most recent one.
 */
export function scopeFilters(scope: DiscoverScope, now: Date = new Date()): Pick<EventFilters, 'from' | 'to' | 'order'> {
    const startOfToday = new Date(now)
    startOfToday.setHours(0, 0, 0, 0)
    const boundary = startOfToday.toISOString()

    return scope === 'past' ? { to: boundary, order: 'desc' } : { from: boundary, order: 'asc' }
}

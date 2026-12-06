import { describe, it, expect } from 'vitest'
import { parseDiscoverScope, scopeFilters } from './discoverScope'

describe('parseDiscoverScope', () => {
    it('reads "past" and treats everything else as upcoming', () => {
        expect(parseDiscoverScope('past')).toBe('past')
        expect(parseDiscoverScope(null)).toBe('upcoming')
        expect(parseDiscoverScope('')).toBe('upcoming')
        expect(parseDiscoverScope('upcoming')).toBe('upcoming')
        expect(parseDiscoverScope('PAST')).toBe('upcoming')
        expect(parseDiscoverScope('all')).toBe('upcoming')
    })
})

describe('scopeFilters', () => {
    const now = new Date(2026, 11, 6, 21, 45, 30)
    const midnight = new Date(2026, 11, 6, 0, 0, 0, 0).toISOString()

    it('starts upcoming at local midnight today so tonight still counts, soonest first', () => {
        expect(scopeFilters('upcoming', now)).toEqual({ from: midnight, order: 'asc' })
    })

    it('ends past at local midnight today, latest first', () => {
        expect(scopeFilters('past', now)).toEqual({ to: midnight, order: 'desc' })
    })

    it('does not mutate the date it is given', () => {
        const input = new Date(now)
        scopeFilters('upcoming', input)
        expect(input.getTime()).toBe(now.getTime())
    })

    it('gives a stable boundary for every moment of one day', () => {
        const early = scopeFilters('upcoming', new Date(2026, 11, 6, 0, 0, 1))
        const late = scopeFilters('upcoming', new Date(2026, 11, 6, 23, 59, 59))
        expect(early).toEqual(late)
    })
})

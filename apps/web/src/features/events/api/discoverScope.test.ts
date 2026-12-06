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
    const now = new Date(2026, 11, 6, 21, 45, 30, 123)
    const hour = new Date(2026, 11, 6, 21, 0, 0, 0).toISOString()

    it('starts upcoming at the current hour, soonest first', () => {
        expect(scopeFilters('upcoming', now)).toEqual({ from: hour, order: 'asc' })
    })

    it('ends past a millisecond before the current hour, latest first', () => {
        const justBefore = new Date(new Date(2026, 11, 6, 21, 0, 0, 0).getTime() - 1).toISOString()
        expect(scopeFilters('past', now)).toEqual({ to: justBefore, order: 'desc' })
    })

    it('never puts one instant in both lists', () => {
        const upcoming = scopeFilters('upcoming', now)
        const past = scopeFilters('past', now)
        expect(new Date(past.to!).getTime()).toBeLessThan(new Date(upcoming.from!).getTime())
    })

    it('does not mutate the date it is given', () => {
        const input = new Date(now)
        scopeFilters('upcoming', input)
        expect(input.getTime()).toBe(now.getTime())
    })

    it('gives a stable boundary for every moment within one hour', () => {
        const early = scopeFilters('upcoming', new Date(2026, 11, 6, 21, 0, 1))
        const late = scopeFilters('upcoming', new Date(2026, 11, 6, 21, 59, 59))
        expect(early).toEqual(late)
    })
})

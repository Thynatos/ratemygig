import { describe, it, expect } from 'vitest'
import { resolveEventsProvider } from './env'

const production = { isProduction: true, hasSupabase: true }
const development = { isProduction: false, hasSupabase: true }

describe('resolveEventsProvider', () => {
    it('lets an explicit value win, in production too', () => {
        expect(resolveEventsProvider('mock', production)).toBe('mock')
        expect(resolveEventsProvider('ticketmaster', production)).toBe('ticketmaster')
        expect(resolveEventsProvider('all', development)).toBe('all')
    })

    it('reads the value case-insensitively and ignores surrounding spaces', () => {
        expect(resolveEventsProvider(' ALL ', development)).toBe('all')
        expect(resolveEventsProvider('Ticketmaster', development)).toBe('ticketmaster')
    })

    it('shows real data in a production build with Supabase when the variable is unset or blank', () => {
        expect(resolveEventsProvider(undefined, production)).toBe('all')
        expect(resolveEventsProvider('', production)).toBe('all')
        expect(resolveEventsProvider('   ', production)).toBe('all')
    })

    it('treats an unrecognised value as unset', () => {
        expect(resolveEventsProvider('live', production)).toBe('all')
        expect(resolveEventsProvider('live', development)).toBe('mock')
    })

    it('stays on the demo catalogue in dev and CI', () => {
        expect(resolveEventsProvider(undefined, development)).toBe('mock')
    })

    it('stays on the demo catalogue when there is no Supabase to read from', () => {
        expect(resolveEventsProvider(undefined, { isProduction: true, hasSupabase: false })).toBe('mock')
    })
})

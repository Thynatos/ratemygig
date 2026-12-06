import { describe, it, expect } from 'vitest'
import { buildEventSearchFilter, cleanSearchTerm } from './resolver'

describe('cleanSearchTerm', () => {
    it('trims and collapses whitespace', () => {
        expect(cleanSearchTerm('  Blue   Bird ')).toBe('Blue Bird')
    })

    it('removes LIKE wildcards, backslashes and quotes that would change the pattern', () => {
        expect(cleanSearchTerm('100%_pure\\"x"')).toBe('100 pure x')
    })

    it('drops control characters and caps the length', () => {
        expect(cleanSearchTerm('a\u0000b\nc')).toBe('a b c')
        expect(cleanSearchTerm('x'.repeat(250))).toHaveLength(100)
    })

    it('keeps punctuation that is part of a name', () => {
        expect(cleanSearchTerm("Earth, Wind & Fire")).toBe('Earth, Wind & Fire')
        expect(cleanSearchTerm("Guns N' Roses (live)")).toBe("Guns N' Roses (live)")
    })

    it('reads missing and blank input as nothing to search for', () => {
        expect(cleanSearchTerm(undefined)).toBe('')
        expect(cleanSearchTerm('   ')).toBe('')
        expect(cleanSearchTerm('%_%')).toBe('')
    })
})

describe('buildEventSearchFilter', () => {
    it('matches the gig name alone when no room matches', () => {
        expect(buildEventSearchFilter('Bluebird', [])).toBe('name.ilike."%Bluebird%"')
    })

    it('adds the matching rooms', () => {
        expect(buildEventSearchFilter('Bluebird', ['v-1', 'v-2'])).toBe(
            'name.ilike."%Bluebird%",venue_id.in.(v-1,v-2)'
        )
    })

    it('double-quotes the pattern so commas and parentheses stay inside it', () => {
        const filter = buildEventSearchFilter('Earth, Wind & Fire (live)', ['v-1'])
        expect(filter.startsWith('name.ilike."%Earth, Wind & Fire (live)%",')).toBe(true)
    })
})

import { describe, it, expect } from 'vitest'
import { parsePastedSetlist, PASTE_MAX_NAME_LENGTH, PASTE_MAX_SONGS } from './pasteSetlist'

const names = (text: string) => parsePastedSetlist(text).songs.map(s => s.name)

describe('parsePastedSetlist', () => {
    it('reads one song per line in play order', () => {
        const { songs, dropped } = parsePastedSetlist('Intro\nSecond Song\nThird')
        expect(songs.map(s => [s.name, s.position])).toEqual([
            ['Intro', 0],
            ['Second Song', 1],
            ['Third', 2],
        ])
        expect(dropped).toBe(0)
    })

    it('skips blank lines and handles Windows line endings', () => {
        expect(names('One\r\n\r\n   \r\nTwo\r\n')).toEqual(['One', 'Two'])
    })

    it('strips list numbering and bullets but keeps titles that start with a number', () => {
        expect(names('1. First\n02) Second\n3 - Third\n#4: Fourth\n- Fifth\n• Sixth')).toEqual([
            'First',
            'Second',
            'Third',
            'Fourth',
            'Fifth',
            'Sixth',
        ])
        expect(names('99 Problems\n7 Rings\n1979\n22')).toEqual(['99 Problems', '7 Rings', '1979', '22'])
    })

    it('marks every song after an Encore heading as encore', () => {
        const { songs } = parsePastedSetlist('Main A\nMain B\nEncore\nBis A\nBis B')
        expect(songs.map(s => [s.name, s.isEncore])).toEqual([
            ['Main A', false],
            ['Main B', false],
            ['Bis A', true],
            ['Bis B', true],
        ])
    })

    it.each(['Encore:', 'ENCORE', '— Encore —', '[Encore]', 'Encore 2', 'Second encore', '== Encore =='])(
        'treats "%s" as an encore heading, not a song',
        heading => {
            const { songs } = parsePastedSetlist(`Before\n${heading}\nAfter`)
            expect(songs.map(s => [s.name, s.isEncore])).toEqual([
                ['Before', false],
                ['After', true],
            ])
        }
    )

    it('keeps a song whose title only contains the word encore', () => {
        expect(names('Encore for the Road\nThe Encore Never Ends')).toEqual([
            'Encore for the Road',
            'The Encore Never Ends',
        ])
    })

    it.each(['Encore: Bis', 'Encore - Bis', 'Encore — Bis', 'ENCORE 2: Bis', 'encore:Bis'])(
        'reads "%s" as the first song of the encore',
        line => {
            const { songs } = parsePastedSetlist(`Main\n${line}\nNext`)
            expect(songs.map(s => [s.name, s.isEncore])).toEqual([
                ['Main', false],
                ['Bis', true],
                ['Next', true],
            ])
        }
    )

    it('recognises (encore 2) and [Encore] markers on a title', () => {
        const { songs } = parsePastedSetlist('Closer (encore 2)\nOther [Encore]\nPlain')
        expect(songs.map(s => [s.name, s.isEncore])).toEqual([
            ['Closer', true],
            ['Other', true],
            ['Plain', false],
        ])
    })

    it('marks a single song with a trailing (encore) without starting an encore block', () => {
        const { songs } = parsePastedSetlist('Closer (encore)\nNext')
        expect(songs.map(s => [s.name, s.isEncore])).toEqual([
            ['Closer', true],
            ['Next', false],
        ])
    })

    it('collapses inner whitespace and trims long titles', () => {
        const long = 'x'.repeat(PASTE_MAX_NAME_LENGTH + 40)
        const { songs } = parsePastedSetlist(`  Too    many   spaces \n${long}`)
        expect(songs[0].name).toBe('Too many spaces')
        expect(songs[1].name).toHaveLength(PASTE_MAX_NAME_LENGTH)
    })

    it('keeps repeated songs (a reprise is a second play)', () => {
        expect(names('Song\nOther\nSong')).toEqual(['Song', 'Other', 'Song'])
    })

    it('files songs under the given artist and starts them unflagged', () => {
        const { songs } = parsePastedSetlist('One', 'artist-1')
        expect(songs[0]).toMatchObject({
            artistId: 'artist-1',
            isDebut: false,
            notes: '',
            isEncore: false,
        })
        expect(songs[0].id).toBeUndefined()
    })

    it('caps the list and reports how many lines were left out', () => {
        const text = Array.from({ length: PASTE_MAX_SONGS + 5 }, (_, i) => `Song ${i}`).join('\n')
        const { songs, dropped } = parsePastedSetlist(text)
        expect(songs).toHaveLength(PASTE_MAX_SONGS)
        expect(dropped).toBe(5)
    })

    it('returns nothing for empty input', () => {
        expect(parsePastedSetlist('')).toEqual({ songs: [], dropped: 0 })
        expect(parsePastedSetlist('  \n \n')).toEqual({ songs: [], dropped: 0 })
    })
})

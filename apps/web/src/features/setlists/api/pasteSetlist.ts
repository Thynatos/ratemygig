import type { SetlistSongDraft } from './setlistImport'

export const PASTE_MAX_SONGS = 60
export const PASTE_MAX_NAME_LENGTH = 120

export interface PastedSetlist {
    songs: SetlistSongDraft[]
    /** Lines left out because they were past the song limit. */
    dropped: number
}

// "1.", "01)", "3 -", "#4", "12:" in front of a title
const LEADING_NUMBER = /^\s*#?\d{1,3}\s*[.):\-–—]\s+/
// "Song (encore)", "Song [Encore 2]" — a trailing marker on the title itself
const TRAILING_ENCORE = /\s*[([]\s*encore(?:\s*\d{1,2})?\s*[)\]]\s*$/i
// "Encore: Song", "Encore - Song", "Encore 2: Song" — the heading and the first encore song on one line
const ENCORE_PREFIX = /^\W*encore(?:\s*\d{1,2})?\s*[:\-–—]\s*(\S.*)$/i
const BULLET = /^\s*[-*•·]\s+/

// "Encore", "Encore:", "Encore 2", "— encore —", "[Encore]", "Second encore"
const ENCORE_HEADING = /^(?:(?:first|second|third|1st|2nd|3rd) )?encore(?: ?(?:\d{1,2}|break|set))?$/

function isEncoreHeading(line: string): boolean {
    if (line.length > 30) return false
    const words = line
        .toLowerCase()
        .replace(/[^\p{L}\p{N} ]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    return ENCORE_HEADING.test(words)
}

/**
 * Turns a pasted block of text into setlist rows, one song per line. Blank lines and
 * leading numbering/bullets are ignored. A line that is just "Encore" starts the encore;
 * a title ending "(encore)" marks only that song. Positions run in play order from 0.
 * Pure: the editor shows the result for review and nothing is saved until the user saves.
 */
export function parsePastedSetlist(text: string, artistId?: string): PastedSetlist {
    const songs: SetlistSongDraft[] = []
    let inEncore = false
    let dropped = 0

    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim()
        if (!line) continue

        if (isEncoreHeading(line)) {
            inEncore = true
            continue
        }

        let title = line
        const prefixed = ENCORE_PREFIX.exec(line)
        if (prefixed) {
            inEncore = true
            title = prefixed[1]
        }

        let name = title.replace(LEADING_NUMBER, '').replace(BULLET, '')
        let isEncore = inEncore
        if (TRAILING_ENCORE.test(name)) {
            name = name.replace(TRAILING_ENCORE, '')
            isEncore = true
        }
        name = name.replace(/\s+/g, ' ').trim().slice(0, PASTE_MAX_NAME_LENGTH).trim()
        if (!name) continue

        if (songs.length >= PASTE_MAX_SONGS) {
            dropped += 1
            continue
        }

        songs.push({
            name,
            position: songs.length,
            isEncore,
            isDebut: false,
            notes: '',
            artistId,
        })
    }

    return { songs, dropped }
}

import { describe, it, expect, vi } from 'vitest'
import { collectDistinctCities } from './resolver'

function pagesOf(rows: Array<{ city: string | null }>, size: number) {
    return vi.fn(async (from: number, to: number) => rows.slice(from, to + 1 > rows.length ? undefined : to + 1).slice(0, size))
}

describe('collectDistinctCities', () => {
    it('keeps asking for pages until one comes back short', async () => {
        const rows = Array.from({ length: 25 }, (_, i) => ({ city: `City ${String(i).padStart(2, '0')}` }))
        const fetchPage = pagesOf(rows, 10)

        const cities = await collectDistinctCities(fetchPage, 10)

        expect(cities).toHaveLength(25)
        expect(fetchPage.mock.calls).toEqual([
            [0, 9],
            [10, 19],
            [20, 29],
        ])
    })

    it('stops after one request when everything fits in a page', async () => {
        const fetchPage = pagesOf([{ city: 'Austin' }], 10)

        expect(await collectDistinctCities(fetchPage, 10)).toEqual(['Austin'])
        expect(fetchPage).toHaveBeenCalledTimes(1)
    })

    it('asks once more when the last page is exactly full, and stops on the empty page', async () => {
        const rows = Array.from({ length: 10 }, (_, i) => ({ city: `C${i}` }))
        const fetchPage = pagesOf(rows, 10)

        expect(await collectDistinctCities(fetchPage, 10)).toHaveLength(10)
        expect(fetchPage).toHaveBeenCalledTimes(2)
    })

    it('trims names so a padded copy is not a second city, and drops blanks and nulls', async () => {
        const fetchPage = pagesOf(
            [{ city: ' Long Beach' }, { city: 'Long Beach' }, { city: 'Brooklyn ' }, { city: 'Brooklyn' }, { city: '  ' }, { city: null }],
            10
        )

        expect(await collectDistinctCities(fetchPage, 10)).toEqual(['Brooklyn', 'Long Beach'])
    })

    it('sorts across pages, not within them', async () => {
        const fetchPage = vi
            .fn()
            .mockResolvedValueOnce([{ city: 'Nashville' }, { city: 'Zurich' }])
            .mockResolvedValueOnce([{ city: 'Austin' }])

        expect(await collectDistinctCities(fetchPage, 2)).toEqual(['Austin', 'Nashville', 'Zurich'])
    })

    it('gives up after the page cap instead of looping forever', async () => {
        const fetchPage = vi.fn(async () => [{ city: 'A' }, { city: 'B' }])

        await collectDistinctCities(fetchPage, 2, 5)

        expect(fetchPage).toHaveBeenCalledTimes(5)
    })

    it('lets a failed page fail the whole lookup', async () => {
        const fetchPage = vi.fn().mockRejectedValue(new Error('boom'))

        await expect(collectDistinctCities(fetchPage, 10)).rejects.toThrow('boom')
    })
})

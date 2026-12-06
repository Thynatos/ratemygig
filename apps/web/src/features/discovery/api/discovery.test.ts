import { describe, it, expect } from 'vitest'
import { onlyEngaged } from './discovery'

describe('onlyEngaged', () => {
    it('drops gigs nobody has planned or reviewed', () => {
        const rows = [
            { event_id: 'a', trending_score: 5 },
            { event_id: 'b', trending_score: 0 },
            { event_id: 'c', trending_score: 1 },
        ]
        expect(onlyEngaged(rows).map(r => r.event_id)).toEqual(['a', 'c'])
    })

    it('reads the score the way PostgREST sends NUMERIC: as a string', () => {
        expect(onlyEngaged([{ trending_score: '0.0' }, { trending_score: '3.0' }])).toEqual([{ trending_score: '3.0' }])
    })

    it('keeps the order it was given and handles an empty list', () => {
        expect(onlyEngaged([])).toEqual([])
        expect(onlyEngaged([{ trending_score: 2 }, { trending_score: 9 }]).map(r => r.trending_score)).toEqual([2, 9])
    })
})

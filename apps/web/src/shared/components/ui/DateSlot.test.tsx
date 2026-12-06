import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { DateSlot } from './Board'

describe('DateSlot', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date(2026, 11, 6, 20, 0, 0))
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('says Tonight for a gig later today', () => {
        render(<DateSlot date={new Date(2026, 11, 6, 21, 30)} />)

        expect(screen.getByText('Tonight')).toBeInTheDocument()
    })

    it('shows the weekday, not Tonight, for a gig that started earlier today', () => {
        render(<DateSlot date={new Date(2026, 11, 6, 18, 0)} />)

        expect(screen.queryByText('Tonight')).not.toBeInTheDocument()
        expect(screen.getByText('Sun')).toBeInTheDocument()
    })

    it('shows the weekday for another day', () => {
        render(<DateSlot date={new Date(2026, 11, 9, 20, 0)} />)

        expect(screen.getByText('Wed')).toBeInTheDocument()
    })

    it('shows TBC for an unreadable date', () => {
        render(<DateSlot date="not a date" />)

        expect(screen.getByText('TBC')).toBeInTheDocument()
    })
})

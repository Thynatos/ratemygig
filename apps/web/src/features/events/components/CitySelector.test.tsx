import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { useState } from 'react'
import { CitySelector } from './CitySelector'
import { useCities } from '../api/events'

vi.mock('../api/events', () => ({ useCities: vi.fn() }))

const STORAGE_KEY = 'ratemygig_selected_city'

function Harness({ initial = '', onChange }: { initial?: string; onChange?: (city: string) => void }) {
    const [city, setCity] = useState(initial)
    return (
        <CitySelector
            value={city}
            onChange={next => {
                onChange?.(next)
                setCity(next)
            }}
        />
    )
}

beforeEach(() => {
    localStorage.clear()
    vi.mocked(useCities).mockReturnValue({
        data: ['Austin', 'Chicago', 'Nashville'],
        isLoading: false,
    } as unknown as ReturnType<typeof useCities>)
})

describe('CitySelector', () => {
    it('stays on Everywhere when no city was remembered, instead of picking the first one', () => {
        const onChange = vi.fn()
        render(<Harness onChange={onChange} />)

        expect(onChange).not.toHaveBeenCalled()
        expect(screen.getByRole('button', { expanded: false })).toHaveTextContent('Everywhere')
    })

    it('restores a remembered city that is still on offer', () => {
        localStorage.setItem(STORAGE_KEY, 'Chicago')
        const onChange = vi.fn()
        render(<Harness onChange={onChange} />)

        expect(onChange).toHaveBeenCalledWith('Chicago')
        expect(screen.getByRole('button', { expanded: false })).toHaveTextContent('Chicago')
    })

    it('ignores a remembered city that is no longer on offer', () => {
        localStorage.setItem(STORAGE_KEY, 'Atlantis')
        const onChange = vi.fn()
        render(<Harness onChange={onChange} />)

        expect(onChange).not.toHaveBeenCalled()
    })

    it('remembers a chosen city', () => {
        render(<Harness />)

        fireEvent.click(screen.getByRole('button', { expanded: false }))
        fireEvent.click(screen.getByRole('option', { name: 'Nashville' }))

        expect(localStorage.getItem(STORAGE_KEY)).toBe('Nashville')
    })

    it('keeps the city cleared when it is removed from outside the picker (a filter chip, Clear all)', () => {
        localStorage.setItem(STORAGE_KEY, 'Austin')
        function WithClear() {
            const [city, setCity] = useState('')
            return (
                <>
                    <CitySelector value={city} onChange={setCity} />
                    <button type="button" onClick={() => setCity('')}>
                        clear chip
                    </button>
                </>
            )
        }
        render(<WithClear />)
        expect(screen.getByRole('button', { name: /City/ })).toHaveTextContent('Austin')

        fireEvent.click(screen.getByRole('button', { name: 'clear chip' }))

        expect(screen.getByRole('button', { name: /City/ })).toHaveTextContent('Everywhere')
        expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    })

    it('waits for the city list before restoring, so a slow load still restores', () => {
        localStorage.setItem(STORAGE_KEY, 'Chicago')
        const onChange = vi.fn()
        vi.mocked(useCities).mockReturnValue({ data: [], isLoading: true } as unknown as ReturnType<typeof useCities>)
        const { rerender } = render(<Harness onChange={onChange} />)
        expect(onChange).not.toHaveBeenCalled()

        vi.mocked(useCities).mockReturnValue({
            data: ['Austin', 'Chicago'],
            isLoading: false,
        } as unknown as ReturnType<typeof useCities>)
        rerender(<Harness onChange={onChange} />)

        expect(onChange).toHaveBeenCalledWith('Chicago')
    })

    it('lets the user go back to Everywhere and keeps it there', () => {
        localStorage.setItem(STORAGE_KEY, 'Austin')
        render(<Harness />)
        expect(screen.getByRole('button', { expanded: false })).toHaveTextContent('Austin')

        fireEvent.click(screen.getByRole('button', { expanded: false }))
        fireEvent.click(screen.getByRole('option', { name: 'Everywhere' }))

        expect(screen.getByRole('button', { expanded: false })).toHaveTextContent('Everywhere')
        expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    })
})

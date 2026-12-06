import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { DiscoverPage } from './DiscoverPage'
import { useEvents } from '../api/events'

vi.mock('../api/events', () => ({ useEvents: vi.fn(), useCities: vi.fn(() => ({ data: [], isLoading: false })) }))
vi.mock('../api/useFriendsGoing', () => ({ useFriendsGoing: vi.fn(() => ({ data: undefined })) }))
vi.mock('@/features/auth/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('@/features/discovery/components/RecommendedEventsSection', () => ({ RecommendedEventsSection: () => null }))
vi.mock('@/features/discovery/components/TrendingEventsSection', () => ({ TrendingEventsSection: () => null }))
vi.mock('@/features/discovery/components/NearbyVenuesSection', () => ({ NearbyVenuesSection: () => null }))
vi.mock('../components/CitySelector', () => ({
    CitySelector: ({ value, onChange }: { value: string; onChange: (city: string) => void }) => (
        <button type="button" onClick={() => onChange('Nashville')}>
            city:{value || 'Everywhere'}
        </button>
    ),
}))
vi.mock('@/shared/lib/provider-policy', async importOriginal => ({
    ...(await importOriginal<typeof import('@/shared/lib/provider-policy')>()),
    isMockMode: () => false,
    isAllMode: () => true,
    isTicketmasterMode: () => false,
}))

function Where() {
    const location = useLocation()
    return <p data-testid="where">{location.search}</p>
}

function renderAt(url: string) {
    return render(
        <MemoryRouter initialEntries={[url]}>
            <DiscoverPage />
            <Where />
        </MemoryRouter>
    )
}

const lastFilters = () => {
    const calls = vi.mocked(useEvents).mock.calls
    return calls[calls.length - 1][0]
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 6, 20, 15, 0))
    vi.mocked(useEvents).mockReturnValue({
        data: { data: [], count: 0, page: 1, pageSize: 12, hasMore: false },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
    } as unknown as ReturnType<typeof useEvents>)
})

afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
})

describe('DiscoverPage — upcoming and past', () => {
    it('asks for upcoming gigs, soonest first, by default', () => {
        renderAt('/')

        expect(lastFilters()).toMatchObject({ from: new Date(2026, 11, 6, 20, 0).toISOString(), order: 'asc' })
        expect(lastFilters().to).toBeUndefined()
        expect(screen.getByRole('button', { name: 'Upcoming' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('asks for past gigs, latest first, with ?when=past', () => {
        renderAt('/?when=past')

        expect(lastFilters().order).toBe('desc')
        expect(lastFilters().from).toBeUndefined()
        expect(lastFilters().to).toBeDefined()
        expect(screen.getByRole('button', { name: 'Past' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('puts the scope in the URL and sends the user back to the first page', () => {
        renderAt('/?page=3')

        fireEvent.click(screen.getByRole('button', { name: 'Past' }))

        expect(screen.getByTestId('where')).toHaveTextContent('?when=past')
        fireEvent.click(screen.getByRole('button', { name: 'Upcoming' }))
        expect(screen.getByTestId('where')).toHaveTextContent('')
        expect(screen.getByTestId('where').textContent).toBe('')
    })

    it('keeps a scope change made while the search is still debouncing', () => {
        renderAt('/')

        fireEvent.change(screen.getByPlaceholderText('Artist, venue or gig'), { target: { value: 'bluebird' } })
        fireEvent.click(screen.getByRole('button', { name: 'Past' }))
        act(() => {
            vi.advanceTimersByTime(1000)
        })

        const search = new URLSearchParams(screen.getByTestId('where').textContent ?? '')
        expect(search.get('q')).toBe('bluebird')
        expect(search.get('when')).toBe('past')
    })

    it('keeps a city change made while the search is still debouncing', () => {
        renderAt('/')

        fireEvent.change(screen.getByPlaceholderText('Artist, venue or gig'), { target: { value: 'bluebird' } })
        fireEvent.click(screen.getByRole('button', { name: /city:/ }))
        act(() => {
            vi.advanceTimersByTime(1000)
        })

        const search = new URLSearchParams(screen.getByTestId('where').textContent ?? '')
        expect(search.get('q')).toBe('bluebird')
        expect(search.get('city')).toBe('Nashville')
    })

    it('keeps the Past scope when all filters are cleared', () => {
        renderAt('/?when=past&city=Nashville&q=x')

        fireEvent.click(screen.getByRole('button', { name: 'Clear all' }))

        expect(screen.getByTestId('where').textContent).toBe('?when=past')
    })
})

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { PreferencesForm } from './PreferencesForm'
import { useUserPreferences, useUpdatePreferences, useClearPreferences } from '@/features/discovery/api/preferences'
import { usePushToggle } from '@/features/notifications/api/push'
import type { PushToggleView } from '@/features/notifications/lib/push'
import { checkA11y } from '@/test/axe'
import type { UserPreferences } from '@core/index'

vi.mock('@/features/discovery/api/preferences', () => ({
    useUserPreferences: vi.fn(),
    useUpdatePreferences: vi.fn(),
    useClearPreferences: vi.fn(),
}))

vi.mock('@/features/notifications/api/push', () => ({
    usePushToggle: vi.fn(),
}))

vi.mock('@/shared/hooks/useGeolocation', () => ({
    useGeolocation: () => ({
        latitude: null,
        longitude: null,
        error: null,
        isLoading: false,
        isSupported: false,
        requestLocation: vi.fn(),
    }),
}))

const mockUseUserPreferences = vi.mocked(useUserPreferences)
const mockUseUpdatePreferences = vi.mocked(useUpdatePreferences)
const mockUseClearPreferences = vi.mocked(useClearPreferences)
const mockUsePushToggle = vi.mocked(usePushToggle)

const UNSUPPORTED: PushToggleView = {
    kind: 'blocked',
    reason: 'unsupported',
    message: "This browser can't receive push notifications.",
}

let turnOn: ReturnType<typeof vi.fn>
let turnOff: ReturnType<typeof vi.fn>

function mockPush(view: PushToggleView, extra: { isPending?: boolean; failed?: boolean } = {}) {
    mockUsePushToggle.mockReturnValue({
        view,
        isPending: extra.isPending ?? false,
        failed: extra.failed ?? false,
        turnOn,
        turnOff,
    })
}

const fullPrefs: UserPreferences = {
    id: 'pref-1',
    user_id: 'user-1',
    preferred_city: 'London',
    preferred_lat: null,
    preferred_lng: null,
    notify_artist_events: true,
    notify_venue_events: true,
    notify_new_reviews: true,
    notify_comments: false,
    notify_reactions: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
}

let updateMutate: ReturnType<typeof vi.fn>

beforeEach(() => {
    vi.clearAllMocks()
    updateMutate = vi.fn()
    turnOn = vi.fn()
    turnOff = vi.fn()
    mockPush(UNSUPPORTED)
    mockUseUserPreferences.mockReturnValue({
        data: fullPrefs,
        isLoading: false,
    } as unknown as ReturnType<typeof useUserPreferences>)
    mockUseUpdatePreferences.mockReturnValue({
        mutate: updateMutate,
        isPending: false,
    } as unknown as ReturnType<typeof useUpdatePreferences>)
    mockUseClearPreferences.mockReturnValue({
        mutate: vi.fn(),
        isPending: false,
    } as unknown as ReturnType<typeof useClearPreferences>)
})

describe('PreferencesForm notification toggles', () => {
    it('renders five notification toggles', () => {
        render(<PreferencesForm />)
        expect(screen.getAllByRole('switch')).toHaveLength(5)
        expect(screen.getByText('New dates from artists you follow')).toBeInTheDocument()
        expect(screen.getByText('New dates at rooms you follow')).toBeInTheDocument()
        expect(screen.getByText('Reviews from people you follow')).toBeInTheDocument()
        expect(screen.getByText('Replies to your reviews')).toBeInTheDocument()
        expect(screen.getByText('Reactions to your reviews')).toBeInTheDocument()
    })

    it('reflects current preference values', () => {
        render(<PreferencesForm />)
        expect(screen.getByRole('switch', { name: 'New dates from artists you follow' })).toHaveAttribute('aria-checked', 'true')
        expect(screen.getByRole('switch', { name: 'Replies to your reviews' })).toHaveAttribute('aria-checked', 'false')
    })

    it('calls the mutation with the flipped value when a toggle is clicked', () => {
        render(<PreferencesForm />)
        fireEvent.click(screen.getByRole('switch', { name: 'New dates from artists you follow' }))
        expect(updateMutate).toHaveBeenCalledWith({ notify_artist_events: false })
    })

    it('turns an opted-out type back on', () => {
        render(<PreferencesForm />)
        fireEvent.click(screen.getByRole('switch', { name: 'Replies to your reviews' }))
        expect(updateMutate).toHaveBeenCalledWith({ notify_comments: true })
    })

    it('defaults toggles to on when no preferences row exists', () => {
        mockUseUserPreferences.mockReturnValue({
            data: null,
            isLoading: false,
        } as unknown as ReturnType<typeof useUserPreferences>)
        render(<PreferencesForm />)
        for (const toggle of screen.getAllByRole('switch')) {
            expect(toggle).toHaveAttribute('aria-checked', 'true')
        }
        fireEvent.click(screen.getByRole('switch', { name: 'Reactions to your reviews' }))
        expect(updateMutate).toHaveBeenCalledWith({ notify_reactions: false })
    })
})

describe('PreferencesForm push notifications row', () => {
    const PUSH = 'Push notifications on this device'

    it('explains an unsupported browser and offers no switch', () => {
        render(<PreferencesForm />)
        expect(screen.getByText(PUSH)).toBeInTheDocument()
        expect(screen.getByText("This browser can't receive push notifications.")).toBeInTheDocument()
        expect(screen.queryByRole('switch', { name: PUSH })).not.toBeInTheDocument()
        expect(screen.getAllByRole('switch')).toHaveLength(5)
    })

    it.each([
        ['a missing key', 'unconfigured', "Push notifications aren't switched on for ratemygig yet."],
        ['blocked permission', 'denied', "Notifications are blocked for this site. Allow them in your browser's site settings, then come back to turn this on."],
        ['a page with no worker', 'not-ready', "Push isn't ready on this page yet. Reload it and this will appear."],
    ] as const)('explains %s instead of showing a switch', (_label, reason, message) => {
        mockPush({ kind: 'blocked', reason, message })
        render(<PreferencesForm />)
        expect(screen.getByText(message)).toBeInTheDocument()
        expect(screen.queryByRole('switch', { name: PUSH })).not.toBeInTheDocument()
    })

    it('shows an off switch next to the five toggles and turns push on when clicked', () => {
        mockPush({ kind: 'switch', checked: false, disabled: false })
        render(<PreferencesForm />)
        expect(screen.getAllByRole('switch')).toHaveLength(6)

        const toggle = screen.getByRole('switch', { name: PUSH })
        expect(toggle).toHaveAttribute('aria-checked', 'false')
        fireEvent.click(toggle)
        expect(turnOn).toHaveBeenCalledTimes(1)
        expect(turnOff).not.toHaveBeenCalled()
        expect(updateMutate).not.toHaveBeenCalled()
    })

    it('shows an on switch and turns push off when clicked', () => {
        mockPush({ kind: 'switch', checked: true, disabled: false })
        render(<PreferencesForm />)

        const toggle = screen.getByRole('switch', { name: PUSH })
        expect(toggle).toHaveAttribute('aria-checked', 'true')
        fireEvent.click(toggle)
        expect(turnOff).toHaveBeenCalledTimes(1)
        expect(turnOn).not.toHaveBeenCalled()
    })

    it('disables the switch while the device state loads or a change is in flight', () => {
        mockPush({ kind: 'switch', checked: false, disabled: true })
        const { unmount } = render(<PreferencesForm />)
        expect(screen.getByRole('switch', { name: PUSH })).toBeDisabled()
        unmount()

        mockPush({ kind: 'switch', checked: false, disabled: false }, { isPending: true })
        render(<PreferencesForm />)
        const toggle = screen.getByRole('switch', { name: PUSH })
        expect(toggle).toBeDisabled()
        fireEvent.click(toggle)
        expect(turnOn).not.toHaveBeenCalled()
    })

    it('says so when a change fails', () => {
        mockPush({ kind: 'switch', checked: false, disabled: false }, { failed: true })
        render(<PreferencesForm />)
        expect(screen.getByRole('alert')).toHaveTextContent("Couldn't change push notifications. Try again.")
    })

    it('leaves the five Sprint 1 toggles untouched when push is available', () => {
        mockPush({ kind: 'switch', checked: true, disabled: false })
        render(<PreferencesForm />)
        fireEvent.click(screen.getByRole('switch', { name: 'Reactions to your reviews' }))
        expect(updateMutate).toHaveBeenCalledWith({ notify_reactions: false })
        expect(turnOff).not.toHaveBeenCalled()
    })

    it('has no axe violations in any state', async () => {
        const views: PushToggleView[] = [
            UNSUPPORTED,
            { kind: 'blocked', reason: 'denied', message: 'Notifications are blocked for this site.' },
            { kind: 'switch', checked: false, disabled: false },
            { kind: 'switch', checked: true, disabled: true },
        ]
        for (const view of views) {
            mockPush(view, { failed: view.kind === 'switch' && view.checked })
            const { container, unmount } = render(<PreferencesForm />)
            expect(await checkA11y(container)).toHaveNoViolations()
            unmount()
        }
    })
})

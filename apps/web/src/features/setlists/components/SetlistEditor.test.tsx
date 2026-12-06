import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { checkA11y } from '@/test/axe'
import { SetlistEditor } from './SetlistEditor'
import { ToastProvider } from '@/shared/components/ui/Toast'
import { useAuth } from '@/features/auth/hooks/useAuth'
import {
    useCreateSetlist,
    useUpdateSetlist,
    diffSetlistSongs,
    type EditedSetlistSong,
} from '../api/setlists'
import { useSongSearch } from '../api/songs'
import type { SetlistWithSongs } from '@core/index'

vi.mock('@/features/auth/hooks/useAuth', () => ({ useAuth: vi.fn() }))
vi.mock('../api/setlists', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/setlists')>()),
    useCreateSetlist: vi.fn(),
    useUpdateSetlist: vi.fn(),
}))
vi.mock('../api/songs', () => ({ useSongSearch: vi.fn() }))

type MutateCallbacks<T> = { onSuccess?: (data: T) => void; onError?: (error: unknown) => void }

const createMutate = vi.fn()
const updateMutate = vi.fn()

function renderEditor(props: Partial<Parameters<typeof SetlistEditor>[0]> = {}) {
    return render(
        <ToastProvider>
            <SetlistEditor eventId="event-1" onClose={vi.fn()} {...props} />
        </ToastProvider>
    )
}

beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'user-1' } } as unknown as ReturnType<typeof useAuth>)
    vi.mocked(useSongSearch).mockReturnValue({ data: [] } as unknown as ReturnType<typeof useSongSearch>)
    vi.mocked(useCreateSetlist).mockReturnValue({
        mutate: createMutate,
        isPending: false,
    } as unknown as ReturnType<typeof useCreateSetlist>)
    vi.mocked(useUpdateSetlist).mockReturnValue({
        mutate: updateMutate,
        isPending: false,
    } as unknown as ReturnType<typeof useUpdateSetlist>)
})

function savedSong(
    id: string,
    name: string,
    position: number,
    flags: { is_encore?: boolean; is_debut?: boolean } = {}
): SetlistWithSongs['songs'][number] {
    return {
        id,
        setlist_id: 'setlist-1',
        song_id: `song-${id}`,
        position,
        is_encore: false,
        is_debut: false,
        notes: null,
        created_at: '2023-03-15T00:00:00Z',
        ...flags,
        song: { id: `song-${id}`, name, artist_id: 'artist-1', created_at: '2023-03-15T00:00:00Z' },
    }
}

const SAVED: SetlistWithSongs = {
    id: 'setlist-1',
    event_id: 'event-1',
    user_id: 'user-1',
    source: 'manual',
    notes: 'Great night',
    created_at: '2023-03-15T00:00:00Z',
    updated_at: '2023-03-15T00:00:00Z',
    songs: [
        savedSong('row-1', 'Sculptures of Anything Goes', 0),
        savedSong('row-2', 'Brianstorm', 1),
        savedSong('row-3', 'I Wanna Be Yours', 2, { is_encore: true }),
        savedSong('row-4', 'R U Mine?', 3, { is_encore: true }),
    ],
    profile: null,
    event: null,
}

describe('SetlistEditor — editing a saved setlist', () => {
    it('saves removals, reorders and encore/debut changes along with the notes', () => {
        renderEditor({ existingSetlist: SAVED })

        fireEvent.click(screen.getByRole('button', { name: 'Remove Brianstorm' }))
        fireEvent.click(screen.getByRole('button', { name: 'Move R U Mine? earlier' }))
        const rows = screen.getAllByRole('listitem')
        fireEvent.click(within(rows[0]).getByRole('button', { name: 'Debut' }))
        fireEvent.click(within(rows[1]).getByRole('button', { name: 'Encore' }))
        fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'No Brianstorm tonight' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

        expect(createMutate).not.toHaveBeenCalled()
        expect(updateMutate).toHaveBeenCalledTimes(1)
        const [input] = updateMutate.mock.calls[0]
        expect(input).toMatchObject({ setlistId: 'setlist-1', notes: 'No Brianstorm tonight' })
        expect(
            input.songs.map((s: EditedSetlistSong) => [s.setlistSongId, s.position, s.isEncore, s.isDebut])
        ).toEqual([
            ['row-1', 0, false, true],
            ['row-4', 1, false, false],
            ['row-3', 2, true, false],
        ])
        expect(diffSetlistSongs(SAVED.songs, input.songs)).toEqual({
            remove: ['row-2'],
            updates: [
                { id: 'row-1', position: 0, is_encore: false, is_debut: true },
                { id: 'row-4', position: 1, is_encore: false, is_debut: false },
            ],
        })
    })

    it('leaves the songs alone when only the notes change', () => {
        renderEditor({ existingSetlist: SAVED })

        fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Great night, loud crowd' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

        const [input] = updateMutate.mock.calls[0]
        expect(input.notes).toBe('Great night, loud crowd')
        expect(diffSetlistSongs(SAVED.songs, input.songs)).toEqual({ remove: [], updates: [] })
    })

    it('keeps the edits on screen and says so when the save fails', () => {
        updateMutate.mockImplementation((_input: unknown, callbacks: MutateCallbacks<unknown>) =>
            callbacks.onError?.(new Error('Please wait before updating setlists again'))
        )
        const onClose = vi.fn()
        renderEditor({ existingSetlist: SAVED, onClose })

        fireEvent.click(screen.getByRole('button', { name: 'Remove Brianstorm' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

        const alert = screen.getByRole('alert')
        expect(alert).toHaveTextContent("Couldn't save")
        expect(alert).toHaveTextContent('Give it a few seconds before saving again.')
        expect(onClose).not.toHaveBeenCalled()
        const rows = screen.getAllByRole('listitem')
        expect(rows).toHaveLength(3)
        expect(rows[1]).toHaveTextContent('02I Wanna Be Yours')
    })
})

describe('SetlistEditor — pasting a list', () => {
    function paste(text: string) {
        fireEvent.click(screen.getByRole('button', { name: 'Paste a list' }))
        fireEvent.change(screen.getByLabelText('Paste the setlist'), { target: { value: text } })
        fireEvent.click(screen.getByRole('button', { name: 'Add these songs' }))
    }

    it('offers no outside import: nothing about setlist.fm', () => {
        renderEditor()

        expect(screen.queryByLabelText(/setlist\.fm/i)).not.toBeInTheDocument()
        expect(screen.queryByText(/setlist\.fm/i)).not.toBeInTheDocument()
    })

    it('fills the list in play order with the encore marked', () => {
        renderEditor()

        paste('1. Sculptures of Anything Goes\n2. Brianstorm\nEncore\nI Wanna Be Yours\nR U Mine?')

        const rows = screen.getAllByRole('listitem')
        expect(rows).toHaveLength(4)
        expect(rows[0]).toHaveTextContent('01Sculptures of Anything Goes')
        expect(rows[1]).toHaveTextContent('02Brianstorm')
        expect(rows[2]).toHaveTextContent('03I Wanna Be Yours')
        expect(rows[3]).toHaveTextContent('04R U Mine?')
        expect(within(rows[2]).getByText('Encore', { selector: 'p' })).toBeInTheDocument()
        expect(
            screen.getAllByRole('button', { name: 'Encore' }).map(b => b.getAttribute('aria-pressed'))
        ).toEqual(['false', 'false', 'true', 'true'])
        expect(screen.getByRole('status')).toHaveTextContent('Added 4 songs')
    })

    it('adds after the songs already listed instead of replacing them', () => {
        renderEditor()
        fireEvent.change(screen.getByLabelText('Add a song'), { target: { value: 'Do I Wanna Know?' } })
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))

        paste('Brianstorm\nR U Mine?')

        const rows = screen.getAllByRole('listitem')
        expect(rows).toHaveLength(3)
        expect(rows[0]).toHaveTextContent('01Do I Wanna Know?')
        expect(rows[2]).toHaveTextContent('03R U Mine?')
    })

    it('saves the pasted list through useCreateSetlist, filed under the gig’s artist', () => {
        renderEditor({ artistId: 'artist-1' })

        paste('Brianstorm\nEncore\nR U Mine?')
        fireEvent.click(screen.getByRole('button', { name: 'Save setlist' }))

        expect(createMutate).toHaveBeenCalledTimes(1)
        const [input] = createMutate.mock.calls[0]
        expect(input.eventId).toBe('event-1')
        expect(
            input.songs.map((s: { songName: string; position: number; isEncore: boolean; artistId?: string; songId?: string }) => [
                s.position,
                s.songName,
                s.isEncore,
                s.artistId,
                s.songId,
            ])
        ).toEqual([
            [0, 'Brianstorm', false, 'artist-1', undefined],
            [1, 'R U Mine?', true, 'artist-1', undefined],
        ])
    })

    it('leaves pasted songs unfiled on a gig with no single act', () => {
        renderEditor()

        paste('Brianstorm')
        fireEvent.click(screen.getByRole('button', { name: 'Save setlist' }))

        expect(createMutate.mock.calls[0][0].songs[0].artistId).toBeUndefined()
    })

    it('keeps the add button disabled until something is pasted, and says so for blank input', () => {
        renderEditor()
        fireEvent.click(screen.getByRole('button', { name: 'Paste a list' }))

        expect(screen.getByRole('button', { name: 'Add these songs' })).toBeDisabled()
    })

    it('says how many lines were left out past the song limit', () => {
        renderEditor()

        paste(Array.from({ length: 63 }, (_, i) => `Song ${i + 1}`).join('\n'))

        expect(screen.getAllByRole('listitem')).toHaveLength(60)
        expect(screen.getByRole('status')).toHaveTextContent('at most 60 songs, so 3 lines were left out')
    })

    it('closes the panel without adding anything', () => {
        renderEditor()
        fireEvent.click(screen.getByRole('button', { name: 'Paste a list' }))
        fireEvent.change(screen.getByLabelText('Paste the setlist'), { target: { value: 'Brianstorm' } })

        fireEvent.click(screen.getByRole('button', { name: 'Close' }))

        expect(screen.queryByLabelText('Paste the setlist')).not.toBeInTheDocument()
        expect(screen.queryAllByRole('listitem')).toHaveLength(0)
    })

    it('says so when the save fails instead of failing silently', () => {
        createMutate.mockImplementation((_input: unknown, callbacks: MutateCallbacks<unknown>) =>
            callbacks.onError?.(new Error('Please wait before creating another setlist'))
        )
        const onClose = vi.fn()
        renderEditor({ onClose })

        paste('One\nTwo\nThree\nFour')
        fireEvent.click(screen.getByRole('button', { name: 'Save setlist' }))

        const alert = screen.getByRole('alert')
        expect(alert).toHaveTextContent("Couldn't save")
        expect(alert).toHaveTextContent('Give it a few seconds before saving again.')
        expect(onClose).not.toHaveBeenCalled()
        expect(screen.getAllByRole('listitem')).toHaveLength(4)
    })

    it('offers no paste panel when editing an existing setlist', () => {
        const existing = {
            id: 'setlist-1',
            event_id: 'event-1',
            user_id: 'user-1',
            source: 'manual',
            notes: null,
            created_at: '2023-03-15T00:00:00Z',
            updated_at: '2023-03-15T00:00:00Z',
            songs: [],
            profile: null,
            event: null,
        } satisfies SetlistWithSongs
        renderEditor({ existingSetlist: existing })

        expect(screen.queryByRole('button', { name: 'Paste a list' })).not.toBeInTheDocument()
    })

    it('has no axe violations with the panel open and a pasted list on screen', async () => {
        const { container } = renderEditor()
        fireEvent.click(screen.getByRole('button', { name: 'Paste a list' }))
        expect(await checkA11y(container)).toHaveNoViolations()

        fireEvent.change(screen.getByLabelText('Paste the setlist'), { target: { value: 'One\nEncore\nTwo' } })
        fireEvent.click(screen.getByRole('button', { name: 'Add these songs' }))
        expect(await checkA11y(container)).toHaveNoViolations()
    })
})

describe('SetlistEditor — songs added by hand', () => {
    function typeSong(name: string) {
        fireEvent.change(screen.getByLabelText('Add a song'), { target: { value: name } })
    }

    function saveAndGetSongs() {
        fireEvent.click(screen.getByRole('button', { name: 'Save setlist' }))
        expect(createMutate).toHaveBeenCalledTimes(1)
        return createMutate.mock.calls[0][0].songs
    }

    it("files typed songs under the gig's artist", () => {
        renderEditor({ artistId: 'artist-1' })

        typeSong('Brianstorm')
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))

        expect(saveAndGetSongs()).toEqual([
            expect.objectContaining({ songId: '', songName: 'Brianstorm', position: 0, artistId: 'artist-1' }),
        ])
    })

    it("searches only that artist's songs, so a picked song is theirs too", () => {
        vi.mocked(useSongSearch).mockReturnValue({
            data: [{ id: 'song-1', name: 'Brianstorm', artist_id: 'artist-1', created_at: '2023-01-01T00:00:00Z' }],
        } as unknown as ReturnType<typeof useSongSearch>)
        renderEditor({ artistId: 'artist-1' })

        typeSong('Brian')
        expect(useSongSearch).toHaveBeenLastCalledWith('Brian', 'artist-1')
        fireEvent.click(screen.getByRole('button', { name: 'Brianstorm' }))

        expect(saveAndGetSongs()).toEqual([
            expect.objectContaining({ songId: 'song-1', songName: 'Brianstorm', artistId: 'artist-1' }),
        ])
    })

    it('keeps search and new songs unfiled when the gig has no single act', () => {
        renderEditor()

        typeSong('Brianstorm')
        expect(useSongSearch).toHaveBeenLastCalledWith('Brianstorm', undefined)
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))

        const [song] = saveAndGetSongs()
        expect(song.songName).toBe('Brianstorm')
        expect(song.artistId).toBeUndefined()
    })
})

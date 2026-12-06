import { useState, useRef, useEffect, useId } from 'react'
import { X, ChevronUp, ChevronDown } from 'lucide-react'
import { useSongSearch } from '../api/songs'
import { useCreateSetlist, useUpdateSetlist, setlistSaveErrorMessage } from '../api/setlists'
import type { SetlistSongDraft } from '../api/setlistImport'
import { parsePastedSetlist, PASTE_MAX_SONGS } from '../api/pasteSetlist'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { useToast } from '@/shared/hooks/useToast'
import { Button } from '@/shared/components/ui/Button'
import { Input } from '@/shared/components/ui/Input'
import { Textarea } from '@/shared/components/ui/Textarea'
import { sanitizeText } from '@/shared/lib/sanitize'
import { cn } from '@/shared/lib/utils'
import type { SetlistWithSongs } from '@core/index'

const SAVE_TOAST_ID = 'setlist-save'

interface SetlistEditorProps {
    eventId: string
    existingSetlist?: SetlistWithSongs
    onClose: () => void
    /** The artist new songs are searched and filed under (soleArtistId); unset leaves them unfiled. */
    artistId?: string
}

export function SetlistEditor({
    eventId,
    existingSetlist,
    onClose,
    artistId,
}: SetlistEditorProps) {
    const { user } = useAuth()
    const isEditing = !!existingSetlist
    const searchId = useId()
    const pasteId = useId()
    const toast = useToast()

    const [songs, setSongs] = useState<SetlistSongDraft[]>(() => {
        if (!existingSetlist) return []
        return existingSetlist.songs.map(ss => ({
            id: ss.song_id,
            setlistSongId: ss.id,
            name: ss.song?.name ?? 'Unknown',
            position: ss.position,
            isEncore: ss.is_encore,
            isDebut: ss.is_debut,
            notes: ss.notes ?? '',
        }))
    })
    const [setlistNotes, setSetlistNotes] = useState(existingSetlist?.notes ?? '')
    const [searchQuery, setSearchQuery] = useState('')
    const [showSearch, setShowSearch] = useState(false)
    const [showPaste, setShowPaste] = useState(false)
    const [pasteInput, setPasteInput] = useState('')
    const [pasteNote, setPasteNote] = useState('')

    const createSetlist = useCreateSetlist()
    const updateSetlist = useUpdateSetlist()
    const { data: searchResults = [] } = useSongSearch(searchQuery, artistId)

    const searchRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        function handleClickOutside(e: MouseEvent) {
            if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
                setShowSearch(false)
            }
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    // This editor's errors belong to it; they go when the editor does.
    const { dismiss: dismissToast } = toast
    useEffect(
        () => () => {
            dismissToast(SAVE_TOAST_ID)
        },
        [dismissToast]
    )

    // Pasted titles are added after what's already listed; nothing is saved until Save.
    const handlePaste = () => {
        const { songs: pasted, dropped } = parsePastedSetlist(pasteInput, artistId)
        if (pasted.length === 0) {
            setPasteNote('Nothing to add yet — paste one song per line.')
            return
        }
        const room = Math.max(PASTE_MAX_SONGS - songs.length, 0)
        const added = pasted.slice(0, room)
        const left = dropped + (pasted.length - added.length)
        const start = songs.length > 0 ? Math.max(...songs.map(s => s.position)) + 1 : 0
        setSongs(prev => [...prev, ...added.map((song, i) => ({ ...song, position: start + i }))])
        setPasteInput('')
        setShowPaste(false)
        setPasteNote(
            left > 0
                ? `Added ${added.length}. A setlist holds at most ${PASTE_MAX_SONGS} songs, so ${left} ${left === 1 ? 'line was' : 'lines were'} left out.`
                : `Added ${added.length} ${added.length === 1 ? 'song' : 'songs'}. Check the order, then save.`
        )
    }

    const handleAddSong = (songId: string, songName: string) => {
        const nextPosition = songs.length > 0 ? Math.max(...songs.map(s => s.position)) + 1 : 0
        setSongs(prev => [
            ...prev,
            {
                id: songId,
                name: songName,
                position: nextPosition,
                isEncore: false,
                isDebut: false,
                notes: '',
                artistId,
            },
        ])
        setSearchQuery('')
        setShowSearch(false)
    }

    const handleRemoveSong = (index: number) => {
        setSongs(prev => {
            const updated = prev.filter((_, i) => i !== index)
            return updated.map((s, i) => ({ ...s, position: i }))
        })
    }

    const handleMoveSong = (index: number, direction: 'up' | 'down') => {
        const newIndex = direction === 'up' ? index - 1 : index + 1
        if (newIndex < 0 || newIndex >= songs.length) return
        setSongs(prev => {
            const updated = [...prev]
            const [moved] = updated.splice(index, 1)
            updated.splice(newIndex, 0, moved)
            return updated.map((s, i) => ({ ...s, position: i }))
        })
    }

    const handleToggleEncore = (index: number) => {
        setSongs(prev => prev.map((s, i) => (i === index ? { ...s, isEncore: !s.isEncore } : s)))
    }

    const handleToggleDebut = (index: number) => {
        setSongs(prev => prev.map((s, i) => (i === index ? { ...s, isDebut: !s.isDebut } : s)))
    }

    const handleSaveError = (error: unknown) => {
        toast.error({
            id: SAVE_TOAST_ID,
            title: "Couldn't save",
            message: setlistSaveErrorMessage(error),
        })
    }

    const handleSave = () => {
        if (!user) return

        if (isEditing && existingSetlist) {
            updateSetlist.mutate(
                { setlistId: existingSetlist.id, notes: setlistNotes, songs },
                { onSuccess: onClose, onError: handleSaveError }
            )
        } else {
            createSetlist.mutate(
                {
                    eventId,
                    songs: songs.map(s => ({
                        songId: s.id,
                        songName: s.name,
                        artistId: s.artistId,
                        position: s.position,
                        isEncore: s.isEncore,
                        isDebut: s.isDebut,
                        notes: s.notes,
                    })),
                    notes: setlistNotes,
                },
                { onSuccess: onClose, onError: handleSaveError }
            )
        }
    }

    const isPending = createSetlist.isPending || updateSetlist.isPending
    const encoreIndex = songs.findIndex(s => s.isEncore)
    const canCreate = searchQuery.trim().length > 0
    const exactMatch = searchResults.some(
        s => s.name.toLowerCase() === searchQuery.trim().toLowerCase()
    )

    return (
        <div className="space-y-5">
            <div className="flex items-center justify-between gap-4">
                <h2 className="voice-slot text-ui text-bone">
                    {isEditing ? 'Edit the setlist' : 'Write down the setlist'}
                </h2>
                <button type="button" onClick={onClose} className="btn-icon">
                    <X className="w-4 h-4" aria-hidden="true" />
                    <span className="sr-only">Close the editor</span>
                </button>
            </div>

            <Textarea
                label="Notes"
                name="setlist-notes"
                value={setlistNotes}
                onChange={e => setSetlistNotes(e.target.value)}
                placeholder="Anything worth remembering — a cover, a false start, a guest."
                className="min-h-[70px]"
                hint="Optional."
            />

            {!isEditing && (
                <div className="space-y-2">
                    {showPaste ? (
                        <div className="space-y-2">
                            <Textarea
                                id={pasteId}
                                label="Paste the setlist"
                                name="setlist-paste"
                                value={pasteInput}
                                onChange={e => setPasteInput(e.target.value)}
                                placeholder={'Song one\nSong two\nEncore\nSong three'}
                                className="min-h-[140px]"
                                spellCheck={false}
                                hint="One song per line, in the order they were played. A line that just says “Encore” starts the encore. Numbering is ignored. Nothing is saved until you save the setlist."
                            />
                            <div className="flex gap-2">
                                <Button
                                    variant="secondary"
                                    onClick={handlePaste}
                                    disabled={!pasteInput.trim()}
                                >
                                    Add these songs
                                </Button>
                                <Button
                                    variant="ghost"
                                    onClick={() => {
                                        setShowPaste(false)
                                        setPasteInput('')
                                    }}
                                >
                                    Close
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setShowPaste(true)
                                setPasteNote('')
                            }}
                        >
                            Paste a list
                        </Button>
                    )}
                    {pasteNote && (
                        <p className="text-ui-sm text-bone-dim" role="status">
                            {pasteNote}
                        </p>
                    )}
                </div>
            )}

            {!isEditing && (
                <div className="relative" ref={searchRef}>
                    <label htmlFor={searchId} className="input-label">
                        Add a song
                    </label>
                    <div className="flex gap-2">
                        <div className="flex-1 min-w-0">
                            <Input
                                id={searchId}
                                value={searchQuery}
                                onChange={e => {
                                    setSearchQuery(e.target.value)
                                    setShowSearch(true)
                                }}
                                onFocus={() => setShowSearch(true)}
                                placeholder="Song title"
                                autoComplete="off"
                            />
                        </div>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                if (canCreate) handleAddSong('', searchQuery.trim())
                            }}
                            disabled={!canCreate}
                        >
                            Add
                        </Button>
                    </div>

                    {showSearch && canCreate && (
                        <div className="absolute z-10 top-full mt-1 w-full border border-rail-strong bg-board shadow-lift max-h-56 overflow-y-auto">
                            {searchResults.map(song => (
                                <button
                                    key={song.id}
                                    type="button"
                                    onClick={() => handleAddSong(song.id, song.name)}
                                    className="w-full text-left px-3 py-2 text-ui text-bone border-b border-rail transition-colors duration-150 ease-board hover:bg-board-raised"
                                >
                                    {sanitizeText(song.name)}
                                </button>
                            ))}
                            {!exactMatch && (
                                <button
                                    type="button"
                                    onClick={() => handleAddSong('', searchQuery.trim())}
                                    className="w-full text-left px-3 py-2 voice-label text-strip transition-colors duration-150 ease-board hover:bg-board-raised"
                                >
                                    Add “{sanitizeText(searchQuery.trim())}” as a new song
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}

            {songs.length > 0 ? (
                <ol className="rail-list">
                    {songs.map((song, index) => (
                        <li key={index}>
                            {song.isEncore && encoreIndex === index && (
                                <p className="bg-board-raised px-4 py-1.5 voice-label text-strip border-b border-rail">
                                    Encore
                                </p>
                            )}
                            <div className="row items-center gap-2">
                                <span className="row-slot !w-9">
                                    <span className="voice-data text-ui-sm text-bone-faint tabular-nums">
                                        {String(index + 1).padStart(2, '0')}
                                    </span>
                                </span>

                                <span className="row-body !flex-row !items-center !justify-start">
                                    <span className="text-ui text-bone truncate">
                                        {sanitizeText(song.name)}
                                    </span>
                                </span>

                                <span className="row-end !flex-row items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => handleToggleEncore(index)}
                                        aria-pressed={song.isEncore}
                                        className={cn(
                                            'voice-label border px-1.5 py-1 transition-colors duration-150 ease-board',
                                            song.isEncore
                                                ? 'bg-strip text-strip-ink border-strip'
                                                : 'text-bone-faint border-rail hover:text-bone'
                                        )}
                                    >
                                        Encore
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleToggleDebut(index)}
                                        aria-pressed={song.isDebut}
                                        className={cn(
                                            'voice-label border px-1.5 py-1 transition-colors duration-150 ease-board',
                                            song.isDebut
                                                ? 'bg-strip text-strip-ink border-strip'
                                                : 'text-bone-faint border-rail hover:text-bone'
                                        )}
                                    >
                                        Debut
                                    </button>
                                    <span className="flex flex-col">
                                        <button
                                            type="button"
                                            onClick={() => handleMoveSong(index, 'up')}
                                            disabled={index === 0}
                                            className="text-bone-faint hover:text-bone disabled:opacity-30 disabled:cursor-not-allowed"
                                        >
                                            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                                            <span className="sr-only">
                                                Move {sanitizeText(song.name)} earlier
                                            </span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleMoveSong(index, 'down')}
                                            disabled={index === songs.length - 1}
                                            className="text-bone-faint hover:text-bone disabled:opacity-30 disabled:cursor-not-allowed"
                                        >
                                            <ChevronDown
                                                className="w-3.5 h-3.5"
                                                aria-hidden="true"
                                            />
                                            <span className="sr-only">
                                                Move {sanitizeText(song.name)} later
                                            </span>
                                        </button>
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => handleRemoveSong(index)}
                                        className="text-bone-faint hover:text-struck"
                                    >
                                        <X className="w-4 h-4" aria-hidden="true" />
                                        <span className="sr-only">
                                            Remove {sanitizeText(song.name)}
                                        </span>
                                    </button>
                                </span>
                            </div>
                        </li>
                    ))}
                </ol>
            ) : (
                !isEditing && (
                    <p className="border border-dashed border-rail-strong px-4 py-6 text-center text-ui-sm text-bone-faint">
                        No songs yet. Paste a list, or add them in the order they were played.
                    </p>
                )
            )}

            <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onClose}>
                    Cancel
                </Button>
                <Button
                    onClick={handleSave}
                    disabled={!isEditing && songs.length === 0}
                    isLoading={isPending}
                    loadingLabel="Saving the setlist"
                >
                    {isEditing ? 'Save changes' : 'Save setlist'}
                </Button>
            </div>
        </div>
    )
}

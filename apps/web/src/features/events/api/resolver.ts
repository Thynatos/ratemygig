import { supabase } from '@/shared/lib/supabase'
import { env, isSupabaseConfigured, type EventsProviderMode } from '@/shared/lib/env'
import { allowsMockFallback, allowsTicketmasterLive, getDatabaseProviderFilter } from '@/shared/lib/provider-policy'
import { PAGE_SIZES } from '@/shared/lib/constants'
import { ticketUrlsArraySchema, lineupArraySchema } from '@/shared/validation/schemas'
import { mockEventsProvider } from '../providers/mock-provider'
import type { Event, EventFilters, IEventsProvider, PaginatedResponse, Provider, ProviderEvent, TicketUrl } from '@core/index'

export const eventKeys = {
    all: ['events'] as const,
    lists: () => [...eventKeys.all, 'list'] as const,
    list: (filters: EventFilters) => [...eventKeys.lists(), filters] as const,
    details: () => [...eventKeys.all, 'detail'] as const,
    detail: (id: string) => [...eventKeys.details(), id] as const,
}

export type VenueRow = {
    id: string
    name: string
    city: string
    country: string
    lat: number | null
    lng: number | null
    provider_venue_id: string | null
    created_at: string
}

export type EventRow = {
    id: string
    provider: string
    provider_event_id: string
    name: string
    start_at: string
    city: string
    country: string
    venue_id: string | null
    ticket_urls: unknown
    lineup: unknown
    image_url: string | null
    created_at: string
    updated_at: string
    venue: VenueRow | null
}

function parseTicketUrls(raw: unknown): TicketUrl[] {
    return ticketUrlsArraySchema.parse(raw)
}

function parseLineup(raw: unknown): string[] {
    return lineupArraySchema.parse(raw)
}

export function mapEventRow(row: EventRow): Event {
    const venue = row.venue
    return {
        id: row.id,
        provider: row.provider as Provider,
        provider_event_id: row.provider_event_id,
        name: row.name,
        start_at: row.start_at,
        city: row.city,
        country: row.country,
        venue_id: row.venue_id,
        venue: venue
            ? {
                  id: venue.id,
                  name: venue.name,
                  city: venue.city,
                  country: venue.country,
                  lat: venue.lat,
                  lng: venue.lng,
                  provider_venue_id: venue.provider_venue_id,
                  created_at: venue.created_at,
              }
            : undefined,
        ticket_urls: parseTicketUrls(row.ticket_urls),
        lineup: parseLineup(row.lineup),
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

function mapProviderEventToEvent(e: ProviderEvent, provider: Provider): Event {
    const timestamp = new Date().toISOString()

    return {
        id: e.id,
        provider,
        provider_event_id: e.id,
        name: e.name,
        start_at: e.startAt.toISOString(),
        city: e.venue.city,
        country: e.venue.country,
        venue_id: null,
        venue: {
            id: e.venue.id,
            name: e.venue.name,
            city: e.venue.city,
            country: e.venue.country,
            lat: e.venue.lat ?? null,
            lng: e.venue.lng ?? null,
            provider_venue_id: e.venue.id,
            created_at: timestamp,
        },
        ticket_urls: e.ticketUrls,
        lineup: e.artists.map(a => a.name),
        created_at: timestamp,
        updated_at: timestamp,
    }
}

function applyProviderFilter<T extends { eq(column: string, value: string): T }>(query: T, mode: EventsProviderMode): T {
    const provider = getDatabaseProviderFilter(mode)
    if (provider) return query.eq('provider', provider)
    return query
}

function createEmptyPaginatedResponse<T>(page: number, pageSize: number): PaginatedResponse<T> {
    return {
        data: [],
        count: 0,
        page,
        pageSize,
        hasMore: false,
    }
}

function getPagination(filters: EventFilters & { page?: number; pageSize?: number }) {
    return {
        page: filters.page || 1,
        pageSize: filters.pageSize || PAGE_SIZES.EVENTS,
    }
}

async function getTicketmasterLiveProvider(mode: EventsProviderMode): Promise<IEventsProvider | null> {
    if (!allowsTicketmasterLive(mode)) return null

    const key = env.TICKETMASTER_API_KEY?.trim()
    if (!key) return null

    const { createTicketmasterBrowserProvider } = await import('../providers/ticketmaster-browser-provider')
    return createTicketmasterBrowserProvider(key)
}

/** Rooms folded into one search. Their ids travel in the request URL, so the list stays short. */
const SEARCH_VENUE_LIMIT = 100

/** Search boxes get pasted into; a long term can't match a gig name anyway. */
const SEARCH_TERM_MAX_LENGTH = 100

/** Drops what would change the meaning of an ILIKE pattern or break out of a quoted filter value. */
export function cleanSearchTerm(raw: string | undefined): string {
    const printable = Array.from(raw ?? '')
        .map(char => (char.charCodeAt(0) < 32 ? ' ' : char))
        .join('')
    return printable
        .replace(/[%_\\"]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SEARCH_TERM_MAX_LENGTH)
        .trim()
}

/**
 * The PostgREST `or` filter for a search box: the gig's name contains the term, or the gig is at
 * one of the given venues. The pattern is double-quoted so commas and parentheses in a name
 * ("Earth, Wind & Fire") stay part of the value.
 */
export function buildEventSearchFilter(term: string, venueIds: string[]): string {
    const clauses = [`name.ilike."%${term}%"`]
    if (venueIds.length > 0) clauses.push(`venue_id.in.(${venueIds.join(',')})`)
    return clauses.join(',')
}

async function fetchEventsFromDatabase(
    filters: EventFilters & { page?: number; pageSize?: number },
    mode: EventsProviderMode = env.EVENTS_PROVIDER
): Promise<PaginatedResponse<Event> | null> {
    if (!isSupabaseConfigured()) return null

    const { page, pageSize } = getPagination(filters)
    const from = (page - 1) * pageSize
    const to = from + pageSize - 1

    let query = supabase
        .from('events')
        .select('*, venue:venues(*)', { count: 'exact' })
        .order('start_at', { ascending: filters.order !== 'desc' })
        // Many events share a start time; a stable tiebreak keeps pages from overlapping.
        .order('id', { ascending: true })

    query = applyProviderFilter(query, mode)

    if (filters.city?.trim()) {
        query = query.ilike('city', filters.city.trim())
    }
    if (filters.from) {
        query = query.gte('start_at', filters.from)
    }
    if (filters.to) {
        query = query.lte('start_at', filters.to)
    }
    if (filters.venue_id) {
        query = query.eq('venue_id', filters.venue_id)
    }
    if (filters.artist_id) {
        const { data: links, error: linkErr } = await supabase
            .from('event_artists')
            .select('event_id')
            .eq('artist_id', filters.artist_id)
        if (linkErr) throw linkErr
        const ids = (links || []).map(l => l.event_id)
        if (ids.length === 0) {
            return { data: [], count: 0, page, pageSize, hasMore: false }
        }
        query = query.in('id', ids)
    }

    const term = cleanSearchTerm(filters.query)
    if (filters.query?.trim() && !term) {
        // Only wildcard characters were typed ("%", "_"): nothing can match, so don't list everything.
        return { data: [], count: 0, page, pageSize, hasMore: false }
    }
    if (term) {
        // The box says "Artist, venue or gig": match the gig's name or a room whose name matches.
        const { data: rooms, error: roomErr } = await supabase
            .from('venues')
            .select('id')
            .ilike('name', `%${term}%`)
            .limit(SEARCH_VENUE_LIMIT)
        if (roomErr) throw roomErr
        query = query.or(buildEventSearchFilter(term, (rooms ?? []).map(room => room.id)))
    }

    const { data, error, count } = await query.range(from, to)

    if (error) throw error

    const rows = (data || []) as EventRow[]
    const total = count ?? rows.length
    return {
        data: rows.map(mapEventRow),
        count: total,
        page,
        pageSize,
        hasMore: to + 1 < total,
    }
}

async function fetchEventsFromMockProvider(
    filters: EventFilters & { page?: number; pageSize?: number }
): Promise<PaginatedResponse<Event>> {
    const result = await mockEventsProvider.searchEvents({
        city: filters.city || '',
        country: filters.country,
        from: filters.from ? new Date(filters.from) : undefined,
        to: filters.to ? new Date(filters.to) : undefined,
        query: filters.query,
        order: filters.order,
        page: filters.page || 1,
        pageSize: filters.pageSize || PAGE_SIZES.EVENTS,
    })

    const events: Event[] = result.events.map(e => mapProviderEventToEvent(e, 'mock'))
    return {
        data: events,
        count: result.totalCount,
        page: result.page,
        pageSize: result.pageSize,
        hasMore: result.hasMore,
    }
}

async function fetchEventsFromTicketmasterLive(
    filters: EventFilters & { page?: number; pageSize?: number },
    mode: EventsProviderMode = env.EVENTS_PROVIDER
): Promise<PaginatedResponse<Event> | null> {
    const live = await getTicketmasterLiveProvider(mode)
    if (!live) return null

    const result = await live.searchEvents({
        city: filters.city || '',
        country: filters.country,
        from: filters.from ? new Date(filters.from) : undefined,
        to: filters.to ? new Date(filters.to) : undefined,
        query: filters.query,
        order: filters.order,
        page: filters.page || 1,
        pageSize: filters.pageSize || PAGE_SIZES.EVENTS,
    })

    const events = result.events.map(e => mapProviderEventToEvent(e, 'ticketmaster'))
    return {
        data: events,
        count: result.totalCount,
        page: result.page,
        pageSize: result.pageSize,
        hasMore: result.hasMore,
    }
}

async function fetchSingleEventFromDb(
    eventId: string,
    mode: EventsProviderMode = env.EVENTS_PROVIDER
): Promise<Event | null> {
    if (!isSupabaseConfigured()) return null

    const provider = getDatabaseProviderFilter(mode)

    let query = supabase
        .from('events')
        .select('*, venue:venues(*)')
        .eq('id', eventId)

    if (provider) query = query.eq('provider', provider)

    const { data, error } = await query.maybeSingle()

    if (error) throw error
    if (!data) return null
    return mapEventRow(data as EventRow)
}

async function fetchEventFromMockProvider(eventId: string): Promise<Event | null> {
    const providerEvent = await mockEventsProvider.getEvent(eventId)
    if (!providerEvent) return null
    return mapProviderEventToEvent(providerEvent, 'mock')
}

async function fetchEventFromTicketmasterLive(
    eventId: string,
    mode: EventsProviderMode = env.EVENTS_PROVIDER
): Promise<Event | null> {
    const live = await getTicketmasterLiveProvider(mode)
    if (!live) return null

    const providerEvent = await live.getEvent(eventId)
    if (!providerEvent) return null
    return mapProviderEventToEvent(providerEvent, 'ticketmaster')
}

/** PostgREST answers at most this many rows per request, whatever the query asks for. */
export const CITY_PAGE_SIZE = 1000
/** A backstop against a runaway loop; 40 pages is 40,000 rows. */
const CITY_MAX_PAGES = 40

/**
 * Collects the distinct, trimmed, sorted city names from a source that answers one page at a
 * time. A single unpaged request is silently cut at CITY_PAGE_SIZE rows, which on real data
 * ended the city list part-way through the alphabet.
 */
export async function collectDistinctCities(
    fetchPage: (from: number, to: number) => Promise<Array<{ city: string | null }>>,
    pageSize: number = CITY_PAGE_SIZE,
    maxPages: number = CITY_MAX_PAGES
): Promise<string[]> {
    const cities = new Set<string>()
    for (let page = 0; page < maxPages; page++) {
        const rows = await fetchPage(page * pageSize, page * pageSize + pageSize - 1)
        for (const row of rows) {
            const city = row.city?.trim()
            if (city) cities.add(city)
        }
        if (rows.length < pageSize) break
    }
    return [...cities].sort((a, b) => a.localeCompare(b))
}

async function fetchCitiesFromDatabase(mode: EventsProviderMode = env.EVENTS_PROVIDER): Promise<string[] | null> {
    if (!isSupabaseConfigured()) return null

    const provider = getDatabaseProviderFilter(mode)

    // Every provider: the venues table is the short list (one row per room). A single provider:
    // events carry their own city, so no venue-id list has to travel in the URL.
    return collectDistinctCities(async (from, to) => {
        const { data, error } = provider
            ? await supabase
                  .from('events')
                  .select('city')
                  .eq('provider', provider)
                  .order('city')
                  .order('id')
                  .range(from, to)
            : await supabase.from('venues').select('city').order('city').order('id').range(from, to)
        if (error) throw error
        return data ?? []
    })
}

interface ResolveEventsDeps {
    mode: EventsProviderMode
    supabaseConfigured: boolean
    fetchFromDatabase: (filters: EventFilters & { page?: number; pageSize?: number }) => Promise<PaginatedResponse<Event> | null>
    fetchFromMock: (filters: EventFilters & { page?: number; pageSize?: number }) => Promise<PaginatedResponse<Event>>
    fetchFromTicketmasterLive: (
        filters: EventFilters & { page?: number; pageSize?: number }
    ) => Promise<PaginatedResponse<Event> | null>
}

export async function resolveEventsWithDeps(
    filters: EventFilters & { page?: number; pageSize?: number },
    deps: ResolveEventsDeps
): Promise<PaginatedResponse<Event>> {
    const { page, pageSize } = getPagination(filters)
    let fallback = createEmptyPaginatedResponse<Event>(page, pageSize)

    if (deps.supabaseConfigured) {
        const db = await deps.fetchFromDatabase(filters)
        if (db) {
            fallback = db
            if (db.data.length > 0) return db
        }
    }

    if (allowsTicketmasterLive(deps.mode)) {
        const live = await deps.fetchFromTicketmasterLive(filters)
        if (live) {
            fallback = live
            if (live.data.length > 0) return live
        }
    }

    if (allowsMockFallback(deps.mode, deps.supabaseConfigured)) {
        return deps.fetchFromMock(filters)
    }

    return fallback
}

export async function resolveEvents(
    filters: EventFilters & { page?: number; pageSize?: number },
    options?: { mode?: EventsProviderMode; supabaseConfigured?: boolean }
): Promise<PaginatedResponse<Event>> {
    const mode = options?.mode ?? env.EVENTS_PROVIDER
    const supabaseConfigured = options?.supabaseConfigured ?? isSupabaseConfigured()

    return resolveEventsWithDeps(filters, {
        mode,
        supabaseConfigured,
        fetchFromDatabase: nextFilters => fetchEventsFromDatabase(nextFilters, mode),
        fetchFromMock: fetchEventsFromMockProvider,
        fetchFromTicketmasterLive: nextFilters => fetchEventsFromTicketmasterLive(nextFilters, mode),
    })
}

interface ResolveEventDeps {
    mode: EventsProviderMode
    supabaseConfigured: boolean
    fetchFromDatabase: (eventId: string) => Promise<Event | null>
    fetchFromMock: (eventId: string) => Promise<Event | null>
    fetchFromTicketmasterLive: (eventId: string) => Promise<Event | null>
}

export async function resolveEventWithDeps(eventId: string, deps: ResolveEventDeps): Promise<Event> {
    if (deps.supabaseConfigured) {
        const fromDb = await deps.fetchFromDatabase(eventId)
        if (fromDb) return fromDb
    }

    if (allowsTicketmasterLive(deps.mode)) {
        const live = await deps.fetchFromTicketmasterLive(eventId)
        if (live) return live
    }

    if (allowsMockFallback(deps.mode, deps.supabaseConfigured)) {
        const mock = await deps.fetchFromMock(eventId)
        if (mock) return mock
    }

    throw new Error('Event not found')
}

export async function resolveEvent(
    eventId: string,
    options?: { mode?: EventsProviderMode; supabaseConfigured?: boolean }
): Promise<Event> {
    const mode = options?.mode ?? env.EVENTS_PROVIDER
    const supabaseConfigured = options?.supabaseConfigured ?? isSupabaseConfigured()

    return resolveEventWithDeps(eventId, {
        mode,
        supabaseConfigured,
        fetchFromDatabase: id => fetchSingleEventFromDb(id, mode),
        fetchFromMock: fetchEventFromMockProvider,
        fetchFromTicketmasterLive: id => fetchEventFromTicketmasterLive(id, mode),
    })
}

interface ResolveCitiesDeps {
    mode: EventsProviderMode
    supabaseConfigured: boolean
    fetchFromDatabase: () => Promise<string[] | null>
    fetchFromMock: () => Promise<string[]> | string[]
}

export async function resolveCitiesWithDeps(deps: ResolveCitiesDeps): Promise<string[]> {
    if (deps.supabaseConfigured) {
        const fromDb = await deps.fetchFromDatabase()
        if (fromDb && fromDb.length > 0) return fromDb
        if (fromDb && !allowsMockFallback(deps.mode, deps.supabaseConfigured)) return fromDb
    }

    if (allowsMockFallback(deps.mode, deps.supabaseConfigured)) {
        return Promise.resolve(deps.fetchFromMock())
    }

    return []
}

export async function resolveCities(options?: {
    mode?: EventsProviderMode
    supabaseConfigured?: boolean
}): Promise<string[]> {
    const mode = options?.mode ?? env.EVENTS_PROVIDER
    const supabaseConfigured = options?.supabaseConfigured ?? isSupabaseConfigured()

    return resolveCitiesWithDeps({
        mode,
        supabaseConfigured,
        fetchFromDatabase: () => fetchCitiesFromDatabase(mode),
        fetchFromMock: () => mockEventsProvider.getCities(),
    })
}

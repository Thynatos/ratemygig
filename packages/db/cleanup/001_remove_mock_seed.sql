-- ============================================
-- Remove the migration-006 demo catalogue from a live project
-- File: packages/db/cleanup/001_remove_mock_seed.sql
--
-- NOT a migration and NOT run by any job. Paste it into the Supabase SQL editor by hand.
--
-- Why: the demo gigs (Taylor Swift at Madison Square Garden, ...) are fictional. With
-- VITE_EVENTS_PROVIDER=all they appear in Discover's Past list, and the one seed review
-- puts Brixton Academy at the top of the venue chart.
--
-- What it deletes (everything keyed to the mock seed ids):
--   * events with provider = 'mock'. These cascade to event_artists, attendance, REVIEWS (and
--     their photo rows, comments, reactions, tags), setlists, setlist_songs, list_items.
--   * venues with provider_venue_id like 'mock-v-%' and artists with provider_artist_id like
--     'mock-a-%' (artist follows / venue follows on them cascade too).
--
-- What it does NOT delete: files in the review-photos storage bucket for those reviews.
-- Remove them in Storage if the seed review had photos.
--
-- Step 1: run the SELECTs. If the review count is more than the seed review you know about,
--         STOP: real users have reviewed demo gigs and deleting would erase their reviews.
-- Step 2: run the transaction. It rolls back unless you change ROLLBACK to COMMIT.
-- ============================================

-- Step 1: what is there
SELECT 'events'   AS what, count(*) FROM public.events  WHERE provider = 'mock'
UNION ALL
SELECT 'reviews', count(*) FROM public.reviews r JOIN public.events e ON e.id = r.event_id WHERE e.provider = 'mock'
UNION ALL
SELECT 'attendance', count(*) FROM public.attendance a JOIN public.events e ON e.id = a.event_id WHERE e.provider = 'mock'
UNION ALL
SELECT 'setlists', count(*) FROM public.setlists s JOIN public.events e ON e.id = s.event_id WHERE e.provider = 'mock'
UNION ALL
SELECT 'venues', count(*) FROM public.venues WHERE provider_venue_id LIKE 'mock-v-%'
UNION ALL
SELECT 'artists', count(*) FROM public.artists WHERE provider_artist_id LIKE 'mock-a-%';

-- Step 2: delete (dry run: ends in ROLLBACK)
BEGIN;

DELETE FROM public.events  WHERE provider = 'mock';
DELETE FROM public.venues  WHERE provider_venue_id LIKE 'mock-v-%';
DELETE FROM public.artists WHERE provider_artist_id LIKE 'mock-a-%';

-- Check the counts above are now zero, then change ROLLBACK to COMMIT.
ROLLBACK;

# Finish line — plan (written 2026-12-06)

**Definition of done:** the redesigned app (`design/overnight-overhaul`) is live on
production, showing real upcoming gigs from the nightly Ticketmaster ingest, with no
setlist.fm dependency. Everything that writes to production or merges into `main` is
held for the user (see "Hold for the user").

**Why this is the finish line.** On 2026-12-06 production was still `main` @ `ba076c8`
(old neon design), built with `VITE_EVENTS_PROVIDER` unset (mock → 18 seed events, all in
the past). The redesign, Sprints 8/11 and three fix branches sit unmerged on
`design/overnight-overhaul` (23 commits ahead of `main`).

## Work order (non-`main` branches, commit as you go)

1. [x] Merge `origin/main` into the design branch (PR #5/#6 jobs changes). Web 485 + jobs 33 tests green.
2. [x] Remove the setlist.fm import from the editor (terms bar competing use; user will monetize).
       Replace with a first-party "paste a list" import. Keep toasts, `getOrCreateSongId`, all-or-nothing save.
3. [x] Discover: upcoming-only by default; past gigs stay findable (Past toggle + search + artist/venue pages).
4. [x] Verify against real data (`VITE_EVENTS_PROVIDER=all`): Discover, search, detail pages, leaderboards.
       Fix code issues; write SQL for data issues but don't run it.
5. [x] Pushed; release PR #8 `design/overnight-overhaul` → `main` is open (CI green). **Not merged.**
6. [x] Sprint 9 on its own branch (`feat/pwa-push`), PR #9 (base = the release branch, so its diff is Sprint 9 only): PWA
       verified locally (23 checks, offline reload, CSP), push code + migration 019 + tested handler, undeployed.
7. [x] Docs: STATE.md, SPRINTS.md, AGENT_CONTINUATION.md, CONCERNS.md, memory handoff.

## Hold for the user (one checklist, in this order)

1. Set `VITE_EVENTS_PROVIDER=all` in Vercel (Production + Preview) — **before** merging the release, or an
   upcoming-only Discover sits on an all-past mock catalog (an empty production).
2. Merge PR #7 (metro DMAs + date windows) — nightly ingest is then limited to the five metros.
3. Merge the release PR.
4. Anything that writes to the live project: migrations (019+), `supabase login` + function deploys,
   VAPID secrets, cleanup SQL, `ingest.yml` branch runs.
5. Legal before monetizing: Ticketmaster's terms bar deriving revenue from the API; the sanctioned route is
   their affiliate program (Impact). The `impact-site-verification` meta tag is preserved in `index.html`.

6. After #8 merges: retarget PR #9 to `main` (CI only runs for PRs into `main`), then to turn push on, in this order:
   apply migration 019, generate VAPID keys, set the Edge Function secrets, deploy `send-push`, add the Database Webhook,
   and only then set `VITE_VAPID_PUBLIC_KEY` in Vercel (that variable is what makes the toggle appear). Steps are in
   DEPLOYMENT.md → "PWA + Web Push" on that branch. The PWA part needs nothing but the merge.

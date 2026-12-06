import { describe, expect, it } from 'vitest'
import { isDeniedNavigation, isPublicStorageImage } from './routes'

describe('isDeniedNavigation', () => {
    it.each(['/api/og-inject', '/api/og-inject/', '/api', '/api/anything/else'])(
        'keeps %s away from the app shell',
        path => {
            expect(isDeniedNavigation(path)).toBe(true)
        }
    )

    it.each(['/sw.js', '/manifest.webmanifest'])('keeps the worker file %s away from the shell', path => {
        expect(isDeniedNavigation(path)).toBe(true)
    })

    it.each([
        '/',
        '/discover',
        '/r/6f1d2c3b-0000-4000-8000-000000000000',
        '/events/1',
        '/apiary',
        '/apis/list',
        '/profile/sw.js.fan',
    ])('lets %s fall back to the shell', path => {
        expect(isDeniedNavigation(path)).toBe(false)
    })
})

describe('isPublicStorageImage', () => {
    const url = (value: string) => new URL(value)

    it('matches public Supabase Storage objects', () => {
        expect(
            isPublicStorageImage(url('https://abcd1234.supabase.co/storage/v1/object/public/avatar-photos/u/a.webp'))
        ).toBe(true)
        expect(
            isPublicStorageImage(url('https://abcd1234.supabase.co/storage/v1/object/public/og-cache/x.png?v=2'))
        ).toBe(true)
    })

    it('leaves signed (private) objects to the network', () => {
        expect(
            isPublicStorageImage(
                url('https://abcd1234.supabase.co/storage/v1/object/sign/review-photos/u/r/p.webp?token=abc')
            )
        ).toBe(false)
    })

    it('never matches Supabase REST, RPC, auth or function calls', () => {
        for (const path of [
            '/rest/v1/events?select=*',
            '/rest/v1/rpc/get_trending_events',
            '/auth/v1/token?grant_type=refresh_token',
            '/functions/v1/og-image?reviewId=1',
            '/storage/v1/object/list/avatar-photos',
            '/storage/v1/bucket',
        ]) {
            expect(isPublicStorageImage(url(`https://abcd1234.supabase.co${path}`))).toBe(false)
        }
    })

    it('never matches other hosts, even with a Storage-shaped path', () => {
        expect(isPublicStorageImage(url('https://s1.ticketm.net/dam/a.jpg'))).toBe(false)
        expect(isPublicStorageImage(url('https://evil.example/storage/v1/object/public/x.png'))).toBe(false)
        expect(isPublicStorageImage(url('https://supabase.co.evil.example/storage/v1/object/public/x.png'))).toBe(false)
        expect(isPublicStorageImage(url('http://abcd1234.supabase.co/storage/v1/object/public/x.png'))).toBe(false)
    })
})

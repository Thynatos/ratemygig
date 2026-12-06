import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { StaleWhileRevalidate } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'
import { CacheableResponsePlugin } from 'workbox-cacheable-response'
import { NAVIGATION_DENYLIST, isPublicStorageImage } from './sw/routes'
import { parsePushData, resolveClickTarget } from './sw/push'

declare let self: ServiceWorkerGlobalScope & {
    __WB_MANIFEST: Array<string | { url: string; revision: string | null }>
}

// A new worker takes over as soon as it has installed, and the page reloads
// once it activates (registerType: 'autoUpdate'). A bad deploy therefore lasts
// until the next visit, not until every tab is closed.
void self.skipWaiting()
clientsClaim()

self.addEventListener('message', event => {
    if ((event.data as { type?: unknown } | null)?.type === 'SKIP_WAITING') void self.skipWaiting()
})

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

// Offline and deep-link navigations get the cached shell. /api/* is excluded
// so a serverless response is never replaced by index.html.
registerRoute(
    new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: NAVIGATION_DENYLIST })
)

// The only runtime cache: public Supabase Storage images. Supabase REST, RPC and
// auth calls, /api/* and Ticketmaster requests never match, so they always go
// to the network (React Query is the only cache for data).
registerRoute(
    ({ request, url }) => request.destination === 'image' && isPublicStorageImage(url),
    new StaleWhileRevalidate({
        cacheName: 'supabase-public-images',
        plugins: [
            new CacheableResponsePlugin({ statuses: [0, 200] }),
            new ExpirationPlugin({
                maxEntries: 50,
                maxAgeSeconds: 7 * 24 * 60 * 60,
                purgeOnQuotaError: true,
            }),
        ],
    })
)

self.addEventListener('push', event => {
    const message = parsePushData(event.data ? event.data.text() : null)
    event.waitUntil(
        self.registration.showNotification(message.title, {
            body: message.body,
            tag: message.tag,
            icon: '/icons/icon-192.png',
            data: { url: message.url },
        })
    )
})

async function openTarget(target: string): Promise<void> {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin)
    if (existing) {
        try {
            await existing.focus()
            await existing.navigate(target)
            return
        } catch {
            // The window went away or refused to navigate: open a new one.
        }
    }
    await self.clients.openWindow(target)
}

self.addEventListener('notificationclick', event => {
    event.notification.close()
    const data = event.notification.data as { url?: unknown } | null
    event.waitUntil(openTarget(resolveClickTarget(data?.url, self.location.origin)))
})

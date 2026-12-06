// Checks a built (or deployed) copy of the app for the PWA behaviour that unit
// tests cannot reach: the manifest and icons resolve, the worker activates,
// deep links and offline reloads get the cached shell, and /api/* never does.
//   npm run build ; npm run preview        (serves dist on :4173)
//   node scripts/verify-pwa.mjs            (BASE_URL defaults to http://localhost:4173)
//   $env:BASE_URL = 'https://<preview-host>' ; node scripts/verify-pwa.mjs
// `vite preview` sends none of vercel.json's headers, so a local run cannot see a
// Content-Security-Policy problem; against a deployed URL the CSP check at the
// end is meaningful. Any console message about a blocked resource fails the run.
// `vite preview` falls back to index.html for unknown paths, so an /api/* page
// proves nothing by itself; what is checked is whether the WORKER answered it.
import { chromium } from '@playwright/test'

const BASE_URL = (process.env.BASE_URL || 'http://localhost:4173').replace(/\/$/, '')
const failures = []
const check = (ok, label, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`)
    if (!ok) failures.push(label)
}

const browser = await chromium.launch()
try {
    const context = await browser.newContext({ serviceWorkers: 'allow' })
    const page = await context.newPage()
    const cspMessages = []
    page.on('console', message => {
        if (/content security policy|refused to (load|connect|execute|create a worker)/i.test(message.text())) {
            cspMessages.push(message.text())
        }
    })

    const manifestHref = await (async () => {
        await page.goto(`${BASE_URL}/`, { waitUntil: 'load' })
        return page.evaluate(() => document.querySelector('link[rel="manifest"]')?.getAttribute('href') ?? null)
    })()
    check(manifestHref !== null, 'index.html links a manifest', String(manifestHref))

    const manifestResponse = await context.request.get(`${BASE_URL}${manifestHref ?? '/manifest.webmanifest'}`)
    check(manifestResponse.ok(), 'manifest responds 200', `${manifestResponse.status()} ${manifestResponse.headers()['content-type'] ?? ''}`)
    const manifest = await manifestResponse.json()
    check(manifest.display === 'standalone' && manifest.start_url === '/', 'manifest is standalone from /')
    check(manifest.name === 'ratemygig' && Boolean(manifest.short_name), 'manifest has name and short_name')
    const purposes = (manifest.icons ?? []).map(icon => icon.purpose)
    check(purposes.includes('any') && purposes.includes('maskable'), 'manifest has any and maskable icons', purposes.join(','))
    for (const icon of manifest.icons ?? []) {
        const response = await context.request.get(`${BASE_URL}${icon.src}`)
        const bytes = (await response.body()).length
        check(
            response.ok() && (response.headers()['content-type'] ?? '').startsWith('image/png') && bytes < 50 * 1024,
            `icon ${icon.src} resolves as a PNG under 50 kB`,
            `${response.status()} ${bytes} bytes`
        )
    }
    const touch = await context.request.get(`${BASE_URL}/icons/apple-touch-icon.png`)
    check(touch.ok(), 'apple-touch-icon resolves', String(touch.status()))

    const swResponse = await context.request.get(`${BASE_URL}/sw.js`)
    check(
        swResponse.ok() && (swResponse.headers()['content-type'] ?? '').includes('javascript'),
        '/sw.js is served as JavaScript, not the SPA shell',
        `${swResponse.status()} ${swResponse.headers()['content-type'] ?? ''}`
    )

    const scriptURL = await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready
        return registration.active?.scriptURL ?? null
    })
    check(scriptURL !== null && scriptURL.endsWith('/sw.js'), 'service worker activates', String(scriptURL))

    await page.reload({ waitUntil: 'load' })
    const controlled = await page.evaluate(() => navigator.serviceWorker.controller !== null)
    check(controlled, 'the reloaded page is controlled by the worker')

    const fromWorker = async path => {
        const response = await page.goto(`${BASE_URL}${path}`, { waitUntil: 'load' })
        return response ? response.fromServiceWorker() : null
    }
    check((await fromWorker('/events/00000000-0000-0000-0000-000000000000')) === true, 'a deep link is answered by the worker (cached shell)')
    check((await fromWorker('/r/00000000-0000-0000-0000-000000000000')) === true, '/r/:id still gets the shell in a browser')
    check((await fromWorker('/api/og-inject?reviewId=x')) === false, '/api/* navigation is NOT answered by the worker')
    check((await fromWorker('/sw.js')) === false, '/sw.js navigation is NOT answered by the worker')

    await page.goto(`${BASE_URL}/`, { waitUntil: 'load' })
    await context.setOffline(true)
    await page.reload({ waitUntil: 'load' })
    const offlineTitle = await page.title()
    const rootChildren = await page.evaluate(() => document.getElementById('root')?.childElementCount ?? 0)
    check(offlineTitle.startsWith('ratemygig') && rootChildren > 0, 'offline reload renders the app shell', `title="${offlineTitle}" root children=${rootChildren}`)
    await page.goto(`${BASE_URL}/events/offline-deep-link`, { waitUntil: 'load' })
    check((await page.title()).startsWith('ratemygig'), 'offline deep link renders the app shell')
    await context.setOffline(false)

    const cacheNames = await page.evaluate(() => caches.keys())
    check(cacheNames.some(name => name.includes('precache')), 'precache exists', cacheNames.join(', '))
    const precached = await page.evaluate(async () => {
        const names = await caches.keys()
        const urls = []
        for (const name of names.filter(n => n.includes('precache'))) {
            const cache = await caches.open(name)
            for (const request of await cache.keys()) urls.push(new URL(request.url).pathname)
        }
        return urls
    })
    check(precached.length > 0 && !precached.some(path => path.startsWith('/api')), 'precache holds no /api/* entry', `${precached.length} entries`)
    check(!precached.some(path => path.endsWith('.map')), 'precache holds no sourcemaps')
    check(!precached.includes('/og-fallback.png'), 'precache leaves out og-fallback.png')
    check(cspMessages.length === 0, 'no Content-Security-Policy violations were logged', cspMessages.join(' | '))
} finally {
    await browser.close()
}

console.log(failures.length === 0 ? '\nAll PWA checks passed.' : `\n${failures.length} check(s) failed.`)
process.exit(failures.length === 0 ? 0 : 1)

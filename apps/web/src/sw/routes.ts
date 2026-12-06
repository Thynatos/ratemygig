// Request matching for the service worker. Kept free of DOM and worker globals
// so the vitest suite can import it, and so both tsconfigs accept it.

// Navigations the app shell must never answer: serverless functions, and the
// files the browser itself fetches to manage the worker.
export const NAVIGATION_DENYLIST: RegExp[] = [
    /^\/api(\/|$)/,
    /^\/sw\.js$/,
    /^\/manifest\.webmanifest$/,
]

const STORAGE_HOST_SUFFIX = '.supabase.co'
const PUBLIC_OBJECT_PREFIX = '/storage/v1/object/public/'

// Public buckets only (avatars, share-card renders). Signed review-photo URLs
// are deliberately left to the network: each carries a one-hour token, so a
// cache would never hit, and private images must not outlive the session.
export function isPublicStorageImage(url: URL): boolean {
    return (
        url.protocol === 'https:' &&
        url.hostname.endsWith(STORAGE_HOST_SUFFIX) &&
        url.pathname.startsWith(PUBLIC_OBJECT_PREFIX)
    )
}

export function isDeniedNavigation(pathname: string): boolean {
    return NAVIGATION_DENYLIST.some(pattern => pattern.test(pathname))
}

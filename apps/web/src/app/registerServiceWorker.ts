import { registerSW } from 'virtual:pwa-register'
import { logger } from '@/shared/lib/logger'

// Production builds only: `npm run dev` never registers a worker, so hot reload
// and the e2e suite keep talking straight to the dev server.
export function registerServiceWorker(): void {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return

    registerSW({
        immediate: true,
        onRegisterError: error => logger.error('Service worker registration failed', { error }),
    })
}

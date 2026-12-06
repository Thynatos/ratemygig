import { supabase } from '@/shared/lib/supabase'
import { disablePush, type PushRegistration } from '../lib/pushFlow'

// This browser's side of push: its registration and its row in push_subscriptions.
// Kept apart from push.ts (which needs useAuth) so AuthProvider can call
// releasePushOnSignOut without importing itself through the auth hook.

export async function getPushRegistration(): Promise<PushRegistration | undefined> {
    if (!('serviceWorker' in navigator)) return undefined
    // getRegistration() resolves undefined when no worker is registered (the dev
    // server); `ready` would wait for one forever.
    const registered = await navigator.serviceWorker.getRegistration()
    if (!registered) return undefined
    return (await navigator.serviceWorker.ready) as unknown as PushRegistration
}

export function removePushRow(userId: string) {
    return async (endpoint: string) => {
        const { error } = await supabase
            .from('push_subscriptions')
            .delete()
            .eq('user_id', userId)
            .eq('endpoint', endpoint)
        if (error) throw error
    }
}

/**
 * Called before sign-out: this browser's subscription belongs to the account
 * that is leaving, so it must not keep delivering that account's notifications
 * to whoever signs in next. Needs the session (RLS), hence before signOut().
 * Never throws and never waits long: signing out must always work.
 */
export async function releasePushOnSignOut(userId: string | undefined): Promise<void> {
    if (!userId || !('serviceWorker' in navigator)) return
    try {
        await Promise.race([
            disablePush({ getRegistration: getPushRegistration, removeSubscription: removePushRow(userId) }),
            new Promise<void>(resolve => setTimeout(resolve, 3000)),
        ])
    } catch {
        // Best effort: a stale row is pruned when the push service reports it gone.
    }
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { createRateLimiter } from '@/shared/lib/throttle'
import { RATE_LIMITS } from '@/shared/lib/constants'
import {
    derivePushToggle,
    getPushSupport,
    isIosDevice,
    readPushEnvironment,
    toSubscriptionRow,
    type PushPermission,
    type PushToggleView,
} from '../lib/push'
import { PushFlowError, disablePush, enablePush, type EnablePushDeps } from '../lib/pushFlow'
import { getPushRegistration, removePushRow } from './pushDevice'

const pushLimiter = createRateLimiter(RATE_LIMITS.PUSH_TOGGLE)

export const pushKeys = {
    all: ['push-subscription'] as const,
    device: (userId: string) => [...pushKeys.all, userId] as const,
}

function vapidPublicKey(): string | undefined {
    return (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() || undefined
}

function currentPermission(): PushPermission {
    return typeof Notification === 'undefined' ? 'default' : Notification.permission
}

function saveRow(userId: string) {
    return async (subscription: unknown) => {
        const { error } = await supabase
            .from('push_subscriptions')
            .upsert(toSubscriptionRow(userId, subscription), { onConflict: 'user_id,endpoint' })
        if (error) throw error
    }
}

interface DeviceState {
    workerReady: boolean
    subscribed: boolean
}

export function usePushToggle() {
    const queryClient = useQueryClient()
    const { user } = useAuth()
    const userId = user?.id ?? ''
    const key = vapidPublicKey()
    const support = getPushSupport(readPushEnvironment(), key)

    // "On" means this browser holds a subscription AND this account has the row
    // for it: a browser subscription alone could belong to someone else.
    const device = useQuery({
        queryKey: pushKeys.device(userId),
        enabled: support === 'supported' && userId !== '',
        queryFn: async (): Promise<DeviceState> => {
            const registration = await getPushRegistration()
            if (!registration) return { workerReady: false, subscribed: false }
            const subscription = await registration.pushManager.getSubscription()
            if (!subscription) return { workerReady: true, subscribed: false }

            const { data, error } = await supabase
                .from('push_subscriptions')
                .select('id')
                .eq('user_id', userId)
                .eq('endpoint', subscription.endpoint)
                .maybeSingle()
            if (error) throw error
            return { workerReady: true, subscribed: data !== null }
        },
    })

    const refresh = () => queryClient.invalidateQueries({ queryKey: pushKeys.device(userId) })

    const enable = useMutation({
        mutationFn: async () => {
            if (!pushLimiter.allow()) throw new Error('Please wait before changing this again')
            const deps: EnablePushDeps = {
                vapidPublicKey: key ?? '',
                permission: currentPermission,
                requestPermission: () => Notification.requestPermission() as Promise<PushPermission>,
                getRegistration: getPushRegistration,
                saveSubscription: saveRow(userId),
            }
            await enablePush(deps)
        },
        onSettled: refresh,
    })

    const disable = useMutation({
        mutationFn: async () => {
            if (!pushLimiter.allow()) throw new Error('Please wait before changing this again')
            await disablePush({ getRegistration: getPushRegistration, removeSubscription: removePushRow(userId) })
        },
        onSettled: refresh,
    })

    const view: PushToggleView = derivePushToggle({
        support,
        permission: currentPermission(),
        workerReady: device.data?.workerReady ?? device.isLoading,
        subscribed: device.data?.subscribed,
        ios: typeof navigator !== 'undefined' && isIosDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
        standalone:
            typeof window !== 'undefined' &&
            (window.matchMedia('(display-mode: standalone)').matches ||
                (navigator as Navigator & { standalone?: boolean }).standalone === true),
    })

    return {
        view,
        isPending: enable.isPending || disable.isPending,
        // Closing the permission prompt is an answer, not an error worth shouting about.
        failed:
            (enable.isError && !(enable.error instanceof PushFlowError && enable.error.code === 'dismissed')) ||
            disable.isError,
        turnOn: () => {
            disable.reset()
            enable.mutate()
        },
        turnOff: () => {
            enable.reset()
            disable.mutate()
        },
    }
}


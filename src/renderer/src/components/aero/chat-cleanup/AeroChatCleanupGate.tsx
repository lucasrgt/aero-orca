import { useEffect } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  AERO_CHAT_CLEANUP_FIRST_DELAY_MS,
  AERO_CHAT_CLEANUP_INTERVAL_MS
} from '../../../../../shared/aero/aero-chat-cleanup'
import { useAeroChatCleanupSettings } from './aero-chat-cleanup-settings-store'
import { runAeroChatCleanup } from './aero-chat-cleanup-sweep'

/** Runs the automatic chat cleanup while it is on: shortly after start, then every few hours. */
export function AeroChatCleanupGate(): null {
  const settings = useAeroChatCleanupSettings()
  const ready = useAppStoreKey('persistedUIReady')
  const { enabled, idleDays } = settings

  useEffect(() => {
    // A web client's clears would sync to the host; only the desktop window sweeps.
    if (!enabled || !ready || isWebClientLocation()) {
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const sweep = (): void => {
      try {
        runAeroChatCleanup({ enabled, idleDays })
      } catch (error) {
        console.warn('[aero] Chat cleanup failed', error)
      }
      timer = setTimeout(sweep, AERO_CHAT_CLEANUP_INTERVAL_MS)
    }
    timer = setTimeout(sweep, AERO_CHAT_CLEANUP_FIRST_DELAY_MS)
    return () => clearTimeout(timer)
  }, [enabled, idleDays, ready])

  return null
}

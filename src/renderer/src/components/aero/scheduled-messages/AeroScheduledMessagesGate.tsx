import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { sendMessageToAgent } from '@/lib/agent-session/messaging/agent-message-send'
import { aeroScheduledDueAt } from '../../../../../shared/aero/aero-later-command'
import {
  readAeroScheduledMessages,
  removeAeroScheduledMessage,
  retryAeroScheduledMessage,
  useAeroScheduledMessages
} from './aero-scheduled-messages-store'

// A chat still starting or mid-send takes no message yet; try again shortly, then give up.
const RETRY_MS = 15_000
const GIVE_UP_MS = 10 * 60_000
// setTimeout overflows past ~24.8 days; a far send is re-armed instead.
const MAX_TIMER_MS = 2 ** 31 - 1

function windowHasChat(worktreeId: string, sessionId: string): boolean {
  const tabs = useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []
  return tabs.some((tab) => tab.contentType === 'agent-session' && tab.entityId === sessionId)
}

async function deliver(id: string): Promise<void> {
  // Every app window shares the list; the lock and the re-read inside it send each message once.
  await navigator.locks.request('aero.scheduledMessages.send', async () => {
    const message = readAeroScheduledMessages().find((m) => m.id === id)
    if (!message || aeroScheduledDueAt(message) > Date.now()) {
      return
    }
    const late = Date.now() - message.runAt >= GIVE_UP_MS
    // The chat's tab may live in another app window, which sends it; this one waits its turn.
    if (!late && !windowHasChat(message.worktreeId, message.sessionId)) {
      retryAeroScheduledMessage(message.id, Date.now() + RETRY_MS)
      return
    }
    const result = await sendMessageToAgent({
      worktreeId: message.worktreeId,
      target: { kind: 'structured-session', sessionId: message.sessionId },
      prompt: message.text
    })
    if (result.status === 'sent' || result.status === 'unconfirmed') {
      removeAeroScheduledMessage(message.id)
      return
    }
    if (result.status === 'not-ready' && !late) {
      retryAeroScheduledMessage(message.id, Date.now() + RETRY_MS)
      return
    }
    removeAeroScheduledMessage(message.id)
    toast.error(translate('aero.later.failed', 'A scheduled message could not be sent'), {
      description: message.text.slice(0, 200),
      duration: Infinity,
      action: {
        label: translate('aero.later.copy', 'Copy'),
        onClick: () => void navigator.clipboard.writeText(message.text)
      }
    })
  })
}

/** Sends each `/later` message when its time comes, including ones due while Aero was closed. */
export function AeroScheduledMessagesGate(): null {
  const list = useAeroScheduledMessages()
  const ready = useAppStoreKey('persistedUIReady')
  // Bumped by the timer so the effect re-reads the list at the next send time.
  const [tick, setTick] = useState(0)

  useEffect(() => {
    // Each window keeps its own list; a web client's chats belong to the host's window.
    if (!ready || list.length === 0 || isWebClientLocation()) {
      return
    }
    const now = Date.now()
    const due = list.filter((m) => aeroScheduledDueAt(m) <= now)
    due.forEach(
      (m) =>
        void deliver(m.id).catch((error) => console.warn('[aero] Scheduled send failed', error))
    )
    const next = Math.min(...list.map(aeroScheduledDueAt).filter((at) => at > now))
    if (!Number.isFinite(next)) {
      return
    }
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, next - now) + 50)
    const timer = setTimeout(() => setTick((value) => value + 1), delay)
    return () => clearTimeout(timer)
  }, [list, ready, tick])

  return null
}

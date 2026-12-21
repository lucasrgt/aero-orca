import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { sendMessageToAgent } from '@/lib/agent-session/messaging/agent-message-send'
import {
  aeroScheduledDueAt,
  type AeroScheduledFinish,
  type AeroScheduledMessage
} from '../../../../../shared/aero/aero-later-command'
import { useAeroScheduledMessages } from './aero-scheduled-messages-store'

// A chat still starting or reconnecting takes no message yet; try again shortly.
const RETRY_MS = 15_000
// Counted from the first real attempt, so a chat restored late still gets its message.
const GIVE_UP_MS = 10 * 60_000
// setTimeout overflows past ~24.8 days; a far send is re-armed instead.
const MAX_TIMER_MS = 2 ** 31 - 1

function windowHasChat(m: AeroScheduledMessage): boolean {
  const tabs = useAppStore.getState().unifiedTabsByWorktree[m.worktreeId] ?? []
  return tabs.some((tab) => tab.contentType === 'agent-session' && tab.entityId === m.sessionId)
}

async function attempt(m: AeroScheduledMessage): Promise<AeroScheduledFinish> {
  try {
    const result = await sendMessageToAgent({
      worktreeId: m.worktreeId,
      target: { kind: 'structured-session', sessionId: m.sessionId },
      prompt: m.text
    })
    if (result.status === 'sent' || result.status === 'unconfirmed') {
      return { kind: 'sent' }
    }
  } catch (error) {
    console.warn('[aero] Scheduled send failed', error)
  }
  const now = Date.now()
  return now - (m.firstTriedAt ?? now) < GIVE_UP_MS
    ? { kind: 'retry', at: now + RETRY_MS }
    : { kind: 'failed' }
}

async function deliver(id: string): Promise<void> {
  const api = window.api.aeroScheduledMessages
  // Main hands the message to one window at a time; the others leave it be.
  const claimed = await api?.claim(id).catch(() => null)
  if (!api || !claimed) {
    return
  }
  const outcome = await attempt(claimed)
  await api.finish(id, outcome).catch(() => {})
  if (outcome.kind === 'failed') {
    toast.error(translate('aero.later.failed', 'A scheduled message could not be sent'), {
      description: claimed.text.slice(0, 200),
      duration: Infinity,
      action: {
        label: translate('aero.later.copy', 'Copy'),
        onClick: () => void navigator.clipboard.writeText(claimed.text)
      }
    })
  }
}

/** Sends each `/later` message when its time comes from the window that holds its chat,
 *  including messages that came due while Aero was closed. */
export function AeroScheduledMessagesGate(): null {
  const list = useAeroScheduledMessages()
  // Tabs are restored after the UI: before that no window holds any chat.
  const ready = useAppStoreKey('workspaceSessionReady')
  // Bumped by the timer so the effect re-reads the list and this window's tabs.
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!ready || list.length === 0 || isWebClientLocation()) {
      return
    }
    const now = Date.now()
    let next = Infinity
    for (const m of list) {
      const dueAt = aeroScheduledDueAt(m)
      if (dueAt > now) {
        next = Math.min(next, dueAt)
      } else {
        if (windowHasChat(m)) {
          void deliver(m.id)
        }
        // Look again later: a claim held by a closed window expires, and a chat may open here.
        next = Math.min(next, now + RETRY_MS)
      }
    }
    if (!Number.isFinite(next)) {
      return
    }
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, next - now) + 50)
    const timer = setTimeout(() => setTick((value) => value + 1), delay)
    return () => clearTimeout(timer)
  }, [list, ready, tick])

  return null
}

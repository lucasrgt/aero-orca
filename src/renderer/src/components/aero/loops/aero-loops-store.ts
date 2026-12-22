import { useSyncExternalStore } from 'react'
import type {
  AeroChatLoop,
  AeroLoopAction,
  AeroLoopStartResult
} from '../../../../../shared/aero/aero-chat-loop'

const EMPTY: AeroChatLoop[] = []
const listeners = new Set<() => void>()
let list: AeroChatLoop[] = EMPTY
let unsubscribe: (() => void) | null = null

function publish(next: AeroChatLoop[]): void {
  list = next
  listeners.forEach((listener) => listener())
}

// Main runs the loops; this window only shows them.
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const api = window.api.aeroLoops
  if (!unsubscribe && api) {
    unsubscribe = api.onChanged(publish)
    void api
      .list()
      .then(publish)
      .catch(() => {})
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }
}

export function useAeroChatLoop(sessionId: string): AeroChatLoop | null {
  return useSyncExternalStore(
    subscribe,
    () => list.find((loop) => loop.sessionId === sessionId) ?? null,
    () => null
  )
}

export async function startAeroChatLoop(
  sessionId: string,
  command: string
): Promise<AeroLoopStartResult> {
  const refused = { ok: false, reason: 'chat-unavailable' } as const
  return (await window.api.aeroLoops?.start(sessionId, command).catch(() => refused)) ?? refused
}

export function actOnAeroChatLoop(id: string, action: AeroLoopAction): void {
  void window.api.aeroLoops?.act(id, action).catch(() => {})
}

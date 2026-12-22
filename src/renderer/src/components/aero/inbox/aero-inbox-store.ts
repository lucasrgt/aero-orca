import { useEffect, useSyncExternalStore } from 'react'
import type { AeroInboxNote } from '../../../../../shared/aero/aero-inbox'

const EMPTY: readonly AeroInboxNote[] = []
const inboxes = new Map<string, readonly AeroInboxNote[]>()
const watched = new Map<string, number>()
const listeners = new Set<() => void>()
const generations = new Map<string, number>()
let unsubscribe: (() => void) | null = null

function publish(path: string, notes: readonly AeroInboxNote[]): void {
  inboxes.set(path, notes)
  listeners.forEach((listener) => listener())
}

async function load(path: string, read: () => Promise<AeroInboxNote[]>): Promise<void> {
  const request = (generations.get(path) ?? 0) + 1
  generations.set(path, request)
  const notes = await read().catch(() => null)
  // Only the newest request may answer; an older one would bring read notes back.
  if (notes && request === generations.get(path)) {
    publish(path, notes)
  }
}

const list = (path: string) => load(path, () => window.api.aeroInbox.list({ path }))

function watch(path: string): () => void {
  watched.set(path, (watched.get(path) ?? 0) + 1)
  unsubscribe ??= window.api.aeroInbox.onChanged(() => {
    for (const each of watched.keys()) {
      void list(each)
    }
  })
  void list(path)
  return () => {
    const left = (watched.get(path) ?? 1) - 1
    if (left > 0) {
      watched.set(path, left)
      return
    }
    watched.delete(path)
    if (watched.size === 0) {
      unsubscribe?.()
      unsubscribe = null
    }
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The inbox of the local project at `path`, live; null reads nothing. */
export function useAeroInbox(path: string | null): readonly AeroInboxNote[] {
  const notes = useSyncExternalStore(subscribe, () => (path ? (inboxes.get(path) ?? EMPTY) : EMPTY))
  useEffect(() => (path && window.api.aeroInbox ? watch(path) : undefined), [path])
  return notes
}

export function ackAeroInbox(path: string, ids: string[] | 'all'): void {
  void load(path, () => window.api.aeroInbox.ack({ path, ids }))
}

import { useEffect, useSyncExternalStore } from 'react'
import type { AeroInboxListing } from '../../../../../shared/aero/aero-inbox'

const EMPTY: AeroInboxListing = { notes: [], unreadable: false }
const inboxes = new Map<string, AeroInboxListing>()
const watched = new Map<string, number>()
const listeners = new Set<() => void>()
const generations = new Map<string, number>()
let unsubscribe: (() => void) | null = null

function publish(path: string, listing: AeroInboxListing): void {
  inboxes.set(path, listing)
  listeners.forEach((listener) => listener())
}

/** Returns whether the inbox answered. */
async function load(path: string, read: () => Promise<AeroInboxListing>): Promise<boolean> {
  const request = (generations.get(path) ?? 0) + 1
  generations.set(path, request)
  const listing = await read().catch(() => null)
  // Only the newest request may answer; an older one would bring read notes back.
  if (listing && request === generations.get(path)) {
    publish(path, listing)
  }
  return listing !== null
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
export function useAeroInbox(path: string | null): AeroInboxListing {
  const listing = useSyncExternalStore(subscribe, () =>
    path ? (inboxes.get(path) ?? EMPTY) : EMPTY
  )
  useEffect(() => (path && window.api.aeroInbox ? watch(path) : undefined), [path])
  return listing
}

/** Marks notes read; false when that failed, so the caller can say so. */
export function ackAeroInbox(path: string, ids: string[] | 'all'): Promise<boolean> {
  return load(path, () => window.api.aeroInbox.ack({ path, ids }))
}

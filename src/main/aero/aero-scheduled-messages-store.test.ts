import { describe, expect, it } from 'vitest'
import { AeroScheduledMessagesStore } from './aero-scheduled-messages-store'

const message = { id: 'm', sessionId: 's', worktreeId: 'w', text: 'go', runAt: 1_000, createdAt: 0 }

describe('AeroScheduledMessagesStore', () => {
  it('hands a due message to one window until that window settles it or its claim expires', () => {
    let now = 500
    const store = new AeroScheduledMessagesStore(
      null,
      () => {},
      () => now
    )
    store.add(message)
    expect(store.claim('m', 1)).toBeNull()

    now = 1_000
    expect(store.claim('m', 1)).toMatchObject({ id: 'm', firstTriedAt: 1_000 })
    expect(store.claim('m', 2)).toBeNull()
    // Only the claiming window settles the send.
    store.finish('m', 2, { kind: 'sent' })
    expect(store.read()).toHaveLength(1)

    store.finish('m', 1, { kind: 'retry', at: 16_000 })
    expect(store.claim('m', 2)).toBeNull()
    now = 16_000
    expect(store.claim('m', 2)).toMatchObject({ firstTriedAt: 1_000 })

    // A window that vanished mid-send frees the message after the claim window.
    now = 16_000 + 2 * 60_000 + 1
    expect(store.claim('m', 1)).not.toBeNull()
    store.finish('m', 1, { kind: 'sent' })
    expect(store.read()).toEqual([])
  })
})

describe('AeroScheduledMessagesStore restart', () => {
  it('starts a fresh give-up clock for a message whose retries began before a restart', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const path = join(mkdtempSync(join(tmpdir(), 'aero-later-')), 'list.json')
    writeFileSync(path, JSON.stringify([{ ...message, firstTriedAt: 1_000, retryAt: 2_000 }]))
    const store = new AeroScheduledMessagesStore(
      path,
      () => {},
      () => 3_600_000
    )
    expect(store.claim('m', 1)).toMatchObject({ firstTriedAt: 3_600_000 })
  })
})

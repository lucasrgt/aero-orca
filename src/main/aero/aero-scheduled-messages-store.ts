import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  aeroScheduledDueAt,
  parseAeroScheduledMessages,
  type AeroScheduledFinish,
  type AeroScheduledMessage
} from '../../shared/aero/aero-later-command'
import { writePluginFileAtomically } from '../plugins/installation/plugin-atomic-file-write'

const FILE = 'aero-scheduled-messages.json'
// A window that claimed a send and then vanished (closed, crashed) frees it after this.
const CLAIM_MS = 2 * 60_000
// A message no window has taken a day after its time belongs to a chat that is gone.
const ORPHAN_MS = 24 * 60 * 60_000

type Claim = { by: number; until: number }

/** The one copy of the `/later` list: main serializes every change, so app windows never race. */
export class AeroScheduledMessagesStore {
  private list: AeroScheduledMessage[] | null = null
  private readonly claims = new Map<string, Claim>()
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly path: string | null,
    private readonly onChange: (list: AeroScheduledMessage[]) => void,
    private readonly now: () => number = Date.now
  ) {}

  private load(): AeroScheduledMessage[] {
    if (this.list) {
      return this.list
    }
    let raw: string | null = null
    try {
      raw = this.path ? readFileSync(this.path, 'utf8') : null
    } catch {
      // No file yet: nothing is scheduled.
    }
    const cutoff = this.now() - ORPHAN_MS
    // A give-up clock from a previous run would drop a chat that is only restoring now.
    this.list = parseAeroScheduledMessages(raw)
      .filter((m) => aeroScheduledDueAt(m) > cutoff)
      .map(({ firstTriedAt: _tried, ...m }) => m)
    return this.list
  }

  private commit(next: AeroScheduledMessage[]): void {
    this.list = next
    this.onChange(next)
    const path = this.path
    if (!path) {
      return
    }
    const contents = `${JSON.stringify(next, null, 2)}\n`
    this.writing = this.writing
      .then(async () => {
        await mkdir(dirname(path), { recursive: true })
        await writePluginFileAtomically(path, contents)
      })
      .catch((error: unknown) => console.warn('[aero] Saving scheduled messages failed', error))
  }

  read(): AeroScheduledMessage[] {
    return this.load()
  }

  add(message: AeroScheduledMessage): boolean {
    if (this.load().some((m) => m.id === message.id)) {
      return false
    }
    this.commit([...this.load(), message])
    return true
  }

  remove(id: string): void {
    this.claims.delete(id)
    if (this.load().some((m) => m.id === id)) {
      this.commit(this.load().filter((m) => m.id !== id))
    }
  }

  sendNow(id: string): void {
    const at = this.now()
    if (!this.load().some((m) => m.id === id)) {
      return
    }
    // A claim from a window that is gone would hold Send now for its full length.
    if ((this.claims.get(id)?.until ?? 0) <= at) {
      this.claims.delete(id)
    }
    this.commit(this.load().map((m) => (m.id === id ? { ...m, retryAt: at } : m)))
  }

  /** Hands a due message to one window; another window's live claim keeps it there. */
  claim(id: string, by: number): AeroScheduledMessage | null {
    const now = this.now()
    const message = this.load().find((m) => m.id === id)
    const held = this.claims.get(id)
    if (!message || aeroScheduledDueAt(message) > now || (held && held.until > now)) {
      return null
    }
    // A day overdue in a running app: its chat came back too late for the message to make sense.
    if (aeroScheduledDueAt(message) <= now - ORPHAN_MS) {
      this.remove(id)
      return null
    }
    this.claims.set(id, { by, until: now + CLAIM_MS })
    if (message.firstTriedAt !== undefined) {
      return message
    }
    const tried = { ...message, firstTriedAt: now }
    this.commit(this.load().map((m) => (m.id === id ? tried : m)))
    return tried
  }

  /** Only the window holding the claim settles the send. */
  finish(id: string, by: number, outcome: AeroScheduledFinish): void {
    if (this.claims.get(id)?.by !== by) {
      return
    }
    this.claims.delete(id)
    if (outcome.kind === 'retry') {
      this.commit(this.load().map((m) => (m.id === id ? { ...m, retryAt: outcome.at } : m)))
      return
    }
    this.remove(id)
  }
}

let shared: AeroScheduledMessagesStore | null = null

export function aeroScheduledMessagesStore(
  onChange: (list: AeroScheduledMessage[]) => void
): AeroScheduledMessagesStore {
  shared ??= new AeroScheduledMessagesStore(
    hasAppEnvironment() ? join(getAppEnvironment().getPath('userData'), FILE) : null,
    onChange
  )
  return shared
}

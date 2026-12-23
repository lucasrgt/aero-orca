import { basename } from 'node:path'
import { AERO_INBOX_SET_ASIDE_KIND, type AeroInboxNote } from '../../../shared/aero/aero-inbox'
import { redactProviderTokens } from '../../../shared/observability/redactor'
import { translateMain } from '../../i18n/main-i18n'
import { readAeroInboxFile } from './aero-inbox-store'
import { readAeroInboxSystemNotices } from './aero-inbox-notice-setting'

const BATCH_MS = 1500
/** An agent in a loop can leave a note a second; the OS hears about them at most this often. */
const SPACING_MS = 30_000

type Notice = { title: string; body: string }

/** Agents and routines write these words, the OS keeps them in its history, and some Linux notification servers read markup. */
function plain(text: string): string {
  const line = redactProviderTokens(text).replace(/\s+/g, ' ').trim()
  return process.platform === 'linux' ? line.replaceAll('<', '‹') : line
}

/** Batches new notes into notices, while `isWanted`; `show` returns nothing and decides whether anyone needs one. */
export function createAeroInboxNotices(
  show: (notice: Notice) => void,
  isWanted: () => boolean | Promise<boolean> = readAeroInboxSystemNotices
): {
  noteChanged: (files: readonly string[]) => Promise<void>
} {
  const seen = new Map<string, number>()
  const startedAt = Date.now()
  let waiting: { note: AeroInboxNote; project: string }[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastShown = 0

  const flush = (): void => {
    timer = undefined
    const batch = waiting
    waiting = []
    if (batch.length === 0) {
      return
    }
    lastShown = Date.now()
    const [{ note, project }] = batch
    show(
      batch.length === 1
        ? { title: plain(note.summary), body: plain(`${project} · ${note.source}`) }
        : {
            title: translateMain('aero.inbox.noticeMany', '{{count}} new Aero notes', {
              count: batch.length
            }),
            body: plain(note.summary)
          }
    )
  }

  return {
    noteChanged: async (files) => {
      const wanted = await isWanted()
      for (const path of files) {
        const file = await readAeroInboxFile(path).catch(() => null)
        if (file === null || file === 'unreadable') {
          continue
        }
        const since = seen.get(path) ?? startedAt
        seen.set(path, Math.max(since, ...file.notes.map((note) => note.at)))
        const fresh = file.notes.filter(
          (note) =>
            note.at > since &&
            !note.read &&
            note.priority !== 'low' &&
            note.count === 1 &&
            note.kind !== AERO_INBOX_SET_ASIDE_KIND
        )
        if (wanted) {
          waiting.push(...fresh.map((note) => ({ note, project: basename(file.project) })))
        }
      }
      if (waiting.length > 0) {
        timer ??= setTimeout(flush, Math.max(BATCH_MS, lastShown + SPACING_MS - Date.now()))
      }
    }
  }
}

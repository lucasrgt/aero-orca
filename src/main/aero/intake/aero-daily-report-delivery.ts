import { ackAeroInbox, depositAeroInbox, listAeroInbox } from '../inbox/aero-inbox-store'

export type AeroDailyReportMessage = {
  root: string
  summary: string
  body: string
}

const FROM = { source: 'autopilot', kind: 'daily-report' }

/**
 * The one place a daily report leaves from. The phone and the desktop announce it as a new inbox note.
 * It carries no dedupe key: an agent could leave an unread note with that key, and this one would be
 * dropped for it.
 */
export async function deliverAeroDailyReport(message: AeroDailyReportMessage): Promise<void> {
  const { root, summary, body } = message
  const id = await depositAeroInbox(root, { ...FROM, summary, body })
  if (id === null) {
    throw new Error('The inbox is full of unread notes that matter more')
  }
  try {
    const older = (await listAeroInbox(root)).notes.filter(
      (note) =>
        note.id !== id && !note.read && note.source === FROM.source && note.kind === FROM.kind
    )
    if (older.length > 0) {
      await ackAeroInbox(
        root,
        older.map((note) => note.id)
      )
    }
  } catch (error) {
    console.warn('[aero] Older daily reports were not marked read', error)
  }
}

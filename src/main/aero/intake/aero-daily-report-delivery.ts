import { ackAeroInbox, depositAeroInbox, listAeroInbox } from '../inbox/aero-inbox-store'

export type AeroDailyReportMessage = {
  root: string
  day: string
  summary: string
  body: string
}

const KEY = 'autopilot-report'

/** The one place a daily report leaves from. The phone and the desktop announce it as a new inbox note. */
export async function deliverAeroDailyReport(message: AeroDailyReportMessage): Promise<void> {
  const dedupeKey = `${KEY}:${message.day}`
  const older = (await listAeroInbox(message.root)).notes.filter(
    (note) => !note.read && note.coalesceKey === KEY && note.dedupeKey !== dedupeKey
  )
  // Not left to be replaced: a note that replaces an unread one is announced to nobody.
  if (older.length > 0) {
    await ackAeroInbox(
      message.root,
      older.map(({ id }) => id)
    )
  }
  await depositAeroInbox(message.root, {
    source: 'autopilot',
    kind: 'daily-report',
    summary: message.summary,
    body: message.body,
    dedupeKey,
    coalesceKey: KEY
  })
}

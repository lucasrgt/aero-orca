import { depositAeroInbox } from '../inbox/aero-inbox-store'

export type AeroDailyReportMessage = {
  root: string
  day: string
  summary: string
  body: string
}

/** The one place a daily report leaves from; the owner's phone hooks in here. */
export async function deliverAeroDailyReport(message: AeroDailyReportMessage): Promise<void> {
  await depositAeroInbox(message.root, {
    source: 'autopilot',
    kind: 'daily-report',
    summary: message.summary,
    body: message.body,
    dedupeKey: `autopilot-report:${message.day}`,
    coalesceKey: 'autopilot-report'
  })
}

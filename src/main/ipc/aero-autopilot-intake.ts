import { app, ipcMain, powerMonitor } from 'electron'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { AeroDispatchStatus } from '../../shared/aero/aero-autopilot-dispatch'
import { onAeroAutonomyControlChange } from '../aero/autonomy/aero-autonomy-control-signal'
import { readAeroAutonomySnapshot } from '../aero/autonomy/aero-autonomy-snapshot'
import { isAeroAutonomyArmed } from '../aero/autonomy/aero-autonomy-store'
import {
  bindAeroUnattendedClaude,
  requestAeroUnattendedUsage
} from '../aero/autonomy/aero-unattended-claude'
import { createAeroWakeTimer } from '../aero/aero-wake-timer'
import { createAeroDailyReport } from '../aero/intake/aero-daily-report'
import { deliverAeroDailyReport } from '../aero/intake/aero-daily-report-delivery'
import { createAeroIntake } from '../aero/intake/aero-intake'
import { readAeroIssues } from '../aero/intake/aero-intake-gather'
import { setAeroReport, setAeroSuggestions } from '../aero/intake/aero-intake-store'
import { importAeroIssues } from '../aero/intake/aero-issue-intake'
import { askAeroSuggestions } from '../aero/intake/aero-suggest-model'
import {
  readAeroDecisionInbox,
  type AeroDecisionServices
} from '../aero/autonomy/aero-decision-inbox'
import { assertAeroTrustedSender } from './aero-trusted-sender'

const LOOK_MS = 5 * 60_000
/** A sleeping computer stops timers, and its clock may change, so the report time is looked at again. */
const REPORT_MAX_MS = 60 * 60_000

const PathInput = lazyZodSchema(() =>
  z.strictObject({ path: z.string().max(4096).refine(isAbsolute) })
)
const SuggestInput = lazyZodSchema(() => PathInput.extend({ enabled: z.boolean() }))
const ReportInput = lazyZodSchema(() =>
  SuggestInput.extend({ time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/) })
)

/** Suggestions, GitHub issues as cards and the daily report, all from the main window. */
export function registerAeroAutopilotIntakeHandlers({
  source,
  roots,
  closing,
  dispatchStatus,
  decisions
}: {
  source: (requested: string) => Promise<string>
  roots: () => Promise<string[]>
  closing: () => boolean
  dispatchStatus: (root: string) => Promise<AeroDispatchStatus>
  decisions: () => AeroDecisionServices
}): void {
  const dataDirectory = app.getPath('userData')
  const services = {
    dataDirectory,
    now: Date.now,
    closing,
    roots,
    readSnapshot: (root: string) => readAeroAutonomySnapshot(root),
    readIssues: readAeroIssues
  }
  const intake = createAeroIntake({
    ...services,
    requestUsage: () => requestAeroUnattendedUsage(60_000),
    bind: () => bindAeroUnattendedClaude(process.env),
    ask: (question) => askAeroSuggestions(question)
  })
  const report = createAeroDailyReport({
    ...services,
    pending: async (root) => (await readAeroDecisionInbox(decisions(), root)).pending,
    held: async (root) =>
      ((await dispatchStatus(root)).held ?? []).map(({ card, title }) => ({ id: card, title })),
    deliver: deliverAeroDailyReport
  })
  const lookTimer = createAeroWakeTimer('Autopilot suggestions', async () =>
    (await intake.tick()) === 'off' ? null : LOOK_MS
  )
  const reportTimer = createAeroWakeTimer('The Autopilot daily report', async () => {
    const wait = await report.tick()
    return wait === null ? null : Math.min(wait, REPORT_MAX_MS)
  })
  const wake = () => {
    lookTimer.wake(1_000)
    reportTimer.wake(1_000)
  }

  ipcMain.handle('aeroAutonomy:intake', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    return intake.status(await source(PathInput.parse(given).path))
  })
  ipcMain.handle('aeroAutonomy:setSuggestions', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const input = SuggestInput.parse(given)
    const root = await source(input.path)
    if (input.enabled && !(await isAeroAutonomyArmed(dataDirectory))) {
      throw new Error('Resume unattended work before switching suggestions on')
    }
    await setAeroSuggestions(dataDirectory, root, input.enabled)
    return intake.status(root)
  })
  ipcMain.handle('aeroAutonomy:importIssues', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    return importAeroIssues(services, await source(PathInput.parse(given).path))
  })
  ipcMain.handle('aeroAutonomy:report', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    return report.status(await source(PathInput.parse(given).path))
  })
  ipcMain.handle('aeroAutonomy:setReport', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const { path, enabled, time } = ReportInput.parse(given)
    const root = await source(path)
    await setAeroReport(dataDirectory, { enabled, time })
    return report.status(root)
  })

  const stopListening = onAeroAutonomyControlChange(wake)
  powerMonitor.on('resume', wake)
  app.once('will-quit', () => {
    stopListening()
    lookTimer.dispose()
    reportTimer.dispose()
  })
  lookTimer.wake(LOOK_MS)
  reportTimer.wake(60_000)
}

import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { CrashReportStore } from '../crash-reporting/reports/crash-report-store'
import { MAX_AERO_CRASH_TEXT, MAX_AERO_CRASH_TITLE } from '../../shared/aero/aero-crash-issue'
import { MAX_USER_NOTES_LENGTH } from '../../shared/crash-reporting/crash-reporting'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { isFullTrustUIRenderer } from './ui'

const ReportId = lazyZodSchema(() => z.string().min(1).max(200))
const Preview = lazyZodSchema(() =>
  z.strictObject({
    reportId: ReportId.optional(),
    notes: z.string().max(MAX_USER_NOTES_LENGTH).optional()
  })
)
const Shown = lazyZodSchema(() =>
  z.strictObject({
    reportId: ReportId.optional(),
    title: z.string().min(1).max(MAX_AERO_CRASH_TITLE),
    text: z.string().min(1).max(MAX_AERO_CRASH_TEXT)
  })
)

// Loaded on use, as upstream keeps report formatting out of the boot graph.
const reports = () => import('../aero/crash/aero-crash-report')

function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero crash report sender')
  }
}

/** Crash reports stay on this computer; a click opens a prefilled issue on the fork's repository. */
export function registerAeroCrashHandlers(store: CrashReportStore): void {
  for (const channel of ['latest', 'preview', 'openIssue']) {
    ipcMain.removeHandler(`aeroCrash:${channel}`)
  }
  ipcMain.handle('aeroCrash:latest', async (event) => {
    trusted(event)
    return (await store.listRecent())[0] ?? null
  })
  ipcMain.handle('aeroCrash:preview', async (event, args: unknown) => {
    trusted(event)
    const { previewAeroCrash } = await reports()
    return previewAeroCrash(store, Preview.parse(args))
  })
  ipcMain.handle('aeroCrash:openIssue', async (event, args: unknown) => {
    trusted(event)
    const { reportId, ...shown } = Shown.parse(args)
    const { aeroCrashIssueUrl } = await reports()
    await shell.openExternal(aeroCrashIssueUrl(shown))
    // Not "sent": only GitHub knows whether the user submitted the issue.
    if (reportId) {
      await store.dismiss(reportId)
    }
  })
}

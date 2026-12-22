import { useState } from 'react'
import { toast } from 'sonner'
import { CopyActionButton } from '@/components/clipboard/CopyActionButton'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import {
  MAX_USER_NOTES_LENGTH,
  type CrashReportRecord
} from '../../../../../shared/crash-reporting/crash-reporting'
import { getDialogTitle, getNotesPlaceholder } from '../../crash-report/crash-report-dialog-copy'
import { useAeroCrashPreview } from './use-aero-crash-preview'

type AeroCrashIssueDialogProps = {
  open: boolean
  report: CrashReportRecord | null
  loading: boolean
  onOpenChange: (open: boolean) => void
  onReportChange: (report: CrashReportRecord | null) => void
}

/** Replaces upstream's "Send report": shows the redacted text, then opens it as an issue on the fork. */
export function AeroCrashIssueDialog({
  open,
  report,
  loading,
  onOpenChange,
  onReportChange
}: AeroCrashIssueDialogProps): React.JSX.Element {
  const t = useTranslate()
  const [notes, setNotes] = useState('')
  const [opening, setOpening] = useState(false)
  const [openFailed, setOpenFailed] = useState(false)
  const { shown, current, failed } = useAeroCrashPreview(open && !loading, report?.id, notes)

  const close = (): void => {
    if (report?.status === 'pending') {
      void window.api.crashReports
        .dismiss({ reportId: report.id })
        .then(() => onReportChange({ ...report, status: 'dismissed' }))
        .catch((error: unknown) => console.error('Failed to dismiss the crash report:', error))
    }
    onOpenChange(false)
  }

  const openIssue = async (): Promise<void> => {
    if (!current) {
      return
    }
    setOpening(true)
    setOpenFailed(false)
    try {
      if (current.shortened) {
        await window.api.ui.writeClipboardText(current.text)
      }
      await window.api.aeroCrash.openIssue({
        ...(current.reportId ? { reportId: current.reportId } : {}),
        title: current.title,
        text: current.text
      })
      if (current.shortened) {
        toast.info(t('aero.crash.pasteIt', 'Full report copied. Paste it into the issue.'))
      }
      close()
    } catch (error) {
      console.error('Failed to open the crash issue:', error)
      setOpenFailed(true)
    }
    setOpening(false)
  }

  const copy = async (): Promise<boolean> => {
    try {
      await window.api.ui.writeClipboardText(current?.text ?? '')
      return true
    } catch {
      toast.error(t('aero.crash.copyFailed', 'The report could not be copied.'))
      return false
    }
  }

  const placeholder = getNotesPlaceholder(report, t)
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent size="form" busy={opening}>
        <DialogHeader>
          <DialogTitle>{getDialogTitle(report, t)}</DialogTitle>
          <DialogDescription>
            {t(
              'aero.crash.explain',
              'Nothing leaves this computer by itself. The button opens a GitHub issue on lucasrgt/aero-orca with the text below; it is posted only if you submit it there.'
            )}
          </DialogDescription>
        </DialogHeader>
        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={3}
          maxLength={MAX_USER_NOTES_LENGTH}
          aria-label={placeholder}
          placeholder={placeholder}
          className="min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-[13px] outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        />
        {shown ? (
          <section
            className="grid min-w-0 gap-1"
            aria-label={t('aero.crash.preview', 'What the issue will contain')}
          >
            <div className="text-[13px] text-muted-foreground">
              {t('aero.crash.preview', 'What the issue will contain')}
            </div>
            <div className="scrollbar-sleek max-h-60 overflow-y-auto rounded-lg border border-input bg-muted/25 px-3 py-2 font-mono text-xs leading-[18px]">
              <div className="text-foreground">{shown.title}</div>
              <pre className="mt-1.5 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                {shown.text}
              </pre>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'aero.crash.redacted',
                'Paths, account and computer names, emails and tokens are already removed. Check for anything else you would not publish.'
              )}
              {shown.shortened
                ? ` ${t(
                    'aero.crash.shortened',
                    'It is too long for a link, so the button also copies all of it for you to paste.'
                  )}`
                : null}
            </p>
          </section>
        ) : null}
        {failed ? (
          <DialogError>
            {t('aero.crash.previewFailed', 'The report could not be prepared.')}
          </DialogError>
        ) : null}
        {openFailed ? (
          <DialogError>
            {t('aero.crash.openFailed', 'The issue page could not be opened.')}
          </DialogError>
        ) : null}
        <DialogFooter
          start={
            <CopyActionButton variant="ghost" size="sm" copy={copy} disabled={!current}>
              {t('aero.crash.copy', 'Copy report')}
            </CopyActionButton>
          }
        >
          <DialogCancel>{t('aero.crash.close', 'Close')}</DialogCancel>
          <Button
            type="button"
            size="sm"
            onClick={() => void openIssue()}
            disabled={!current || opening}
          >
            {t('aero.crash.openIssue', 'Open GitHub issue')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

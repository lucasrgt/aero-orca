import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { isAeroAutopilotRunUnsettled } from '../../../../../shared/aero/aero-autopilot-run'
import type { AeroKanbanPanelCard } from '../../../../../shared/aero/aero-kanban-panel'
import {
  aeroCardIssue,
  type AeroIssueDraft
} from '../../../../../shared/aero/intake/aero-card-issue'

type Props = {
  path: string
  board: string
  card: AeroKanbanPanelCard
  onChanged: () => Promise<void>
}

const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

/** The card's GitHub issue, or the way to create one: only after the exact text was shown, on a click. */
export function AeroCardIssue({ path, board, card, onChanged }: Props): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<AeroIssueDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const target = { path, board, card: card.id }
  const issue = aeroCardIssue(card.desc)
  if (issue) {
    return (
      <Button
        variant="link"
        size="inline"
        onClick={() => openAppHttpLink(issue.url, { destination: 'system' })}
      >
        {t('aero.issue.open', 'Open issue #{{number}} on GitHub', { number: issue.number })}
      </Button>
    )
  }

  async function read() {
    setDraft(null)
    try {
      setDraft(await window.api.aeroKanban.issueDraft(target))
    } catch (reason) {
      setError((before) => before ?? message(reason))
    }
  }

  async function create(digest: string) {
    setBusy(true)
    setError(null)
    try {
      const { number, url, existed } = await window.api.aeroKanban.createIssue({
        ...target,
        digest
      })
      setOpen(false)
      toast.success(
        existed
          ? t(
              'aero.issue.existed',
              'Issue #{{number}} already existed. The card now links to it.',
              {
                number
              }
            )
          : t('aero.issue.created', 'Issue #{{number}} created.', { number }),
        {
          action: {
            label: t('aero.issue.view', 'Open'),
            onClick: () => openAppHttpLink(url, { destination: 'system' })
          }
        }
      )
    } catch (reason) {
      setError(message(reason))
      // The text may have changed under the dialog; what is shown must be what the next click sends.
      await read()
    }
    setBusy(false)
    await onChanged()
  }

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={isAeroAutopilotRunUnsettled(card.autopilotRun)}
        onClick={() => {
          setError(null)
          setOpen(true)
          void read()
        }}
      >
        {t('aero.issue.start', 'Create GitHub issue…')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="form" busy={busy}>
          <DialogHeader>
            <DialogTitle>{t('aero.issue.title', 'Create a GitHub issue')}</DialogTitle>
            <DialogDescription>
              {t(
                'aero.issue.explain',
                'Exactly this is published from your GitHub account. Everyone who can see the repository can read it, and on a public repository that is anyone.'
              )}
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <dl className="grid min-w-0 gap-3 text-[13px]">
              <div className="grid gap-1">
                <dt className="text-muted-foreground">
                  {t('aero.issue.repository', 'Repository')}
                </dt>
                <dd className="font-mono text-xs break-all">
                  {t('aero.issue.target', 'github.com/{{repository}}', {
                    repository: draft.repository
                  })}
                </dd>
              </div>
              <div className="grid gap-1">
                <dt className="text-muted-foreground">{t('aero.issue.issueTitle', 'Title')}</dt>
                <dd className="[overflow-wrap:anywhere]">{draft.title}</dd>
              </div>
              <div className="grid min-w-0 gap-1">
                <dt className="text-muted-foreground">{t('aero.issue.body', 'Text')}</dt>
                <dd className="scrollbar-sleek max-h-60 overflow-y-auto rounded-lg border border-input bg-muted/25 px-3 py-2">
                  <pre className="font-mono text-xs leading-[18px] whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {draft.body}
                  </pre>
                </dd>
              </div>
            </dl>
          )}
          {draft?.secret && (
            <DialogWarning>
              {t(
                'aero.issue.secret',
                'The card seems to hold a password, key or token, so no issue can be created from it. Edit the card first.'
              )}
            </DialogWarning>
          )}
          {!draft && !error && (
            <p role="status" className="text-xs text-muted-foreground">
              {t('aero.issue.reading', 'Preparing the issue…')}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {t(
              'aero.issue.marks',
              'The card then starts with a link to the issue, so its triage has to run again.'
            )}
          </p>
          {error && <DialogError>{error}</DialogError>}
          <DialogFooter>
            <DialogCancel>{t('aero.issue.cancel', 'Cancel')}</DialogCancel>
            <Button
              size="sm"
              disabled={!draft || draft.secret || busy}
              onClick={() => {
                if (draft) {
                  void create(draft.digest)
                }
              }}
            >
              {busy
                ? t('aero.issue.creating', 'Creating…')
                : t('aero.issue.create', 'Create issue')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

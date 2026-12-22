import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  AERO_QUICK_CAPTURE_BOARD,
  aeroQuickCaptureCard
} from '../../../../../shared/aero/aero-quick-capture'

/** AF quick capture: the system-wide shortcut lands here; Enter files the line on the project's Inbox board. */
export function AeroQuickCaptureDialog(): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const activeWorktree = useActiveWorktree()
  const repo = useAppStoreKey('repos', (repos) =>
    activeWorktree
      ? (repos.find((candidate) =>
          repoMatchesHostIdentity(
            candidate,
            activeWorktree.repoId,
            activeWorktree.hostId ?? 'local'
          )
        ) ?? null)
      : null
  )
  const projectPath = repo && getRepoExecutionHostId(repo) === 'local' ? repo.path : null
  const webClient = isWebClientLocation()

  useEffect(() => {
    if (webClient) {
      return
    }
    const api = window.api.aeroQuickCapture
    const take = (): void => {
      void api
        .takePending()
        .then((wanted) => wanted && setOpen(true))
        .catch(() => undefined)
    }
    // A shortcut pressed while this window was still loading is waiting in main.
    take()
    return api.onOpen(take)
  }, [webClient])

  if (webClient) {
    return null
  }

  const submit = async (): Promise<void> => {
    const card = aeroQuickCaptureCard(text)
    if (!card || !projectPath || busy) {
      return
    }
    setBusy(true)
    try {
      await window.api.aeroKanban.mutate({
        path: projectPath,
        tool: 'kanban_card_add',
        args: { board: AERO_QUICK_CAPTURE_BOARD, ...card }
      })
      toast.success(
        t('aero.quickCapture.saved', 'Captured to {{board}} · {{project}}', {
          board: AERO_QUICK_CAPTURE_BOARD,
          project: repo?.displayName ?? ''
        })
      )
      setText('')
      setOpen(false)
      setBusy(false)
    } catch (error) {
      toast.error(t('aero.quickCapture.failed', 'Could not capture'), {
        description: error instanceof Error ? error.message : String(error)
      })
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('aero.quickCapture.title', 'Quick capture')}</DialogTitle>
          <DialogDescription>
            {projectPath
              ? t(
                  'aero.quickCapture.hint',
                  'Enter files it on the {{board}} board of {{project}}. Shift+Enter adds a line.',
                  { board: AERO_QUICK_CAPTURE_BOARD, project: repo?.displayName ?? '' }
                )
              : t('aero.quickCapture.noProject', 'Select a local project to capture into.')}
          </DialogDescription>
        </DialogHeader>
        <Textarea
          autoFocus
          value={text}
          disabled={busy || !projectPath}
          placeholder={t('aero.quickCapture.placeholder', 'An idea, a bug, a task…')}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void submit()
            }
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

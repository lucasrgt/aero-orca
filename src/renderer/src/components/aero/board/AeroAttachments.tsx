import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { AeroAttachmentPreview } from './AeroAttachmentPreview'
import {
  AERO_KANBAN_ATTACHMENT_MAX_BYTES,
  type AeroKanbanPanelApi,
  type AeroKanbanPanelCard
} from '../../../../../shared/aero/aero-kanban-panel'

async function readSelectedFile(file: File | null, limitMessage: string) {
  if (!file || file.size > AERO_KANBAN_ATTACHMENT_MAX_BYTES) {
    throw new Error(limitMessage)
  }
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
}

export function AeroAttachments({
  path,
  board,
  card,
  onChanged
}: {
  path: string
  board: string
  card: AeroKanbanPanelCard
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const field = useId()
  const alive = useRef(true)
  const pending = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [previewed, setPreviewed] = useState<string | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  async function run(attachmentPath?: string) {
    if (pending.current) {
      return
    }
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      let request: Parameters<AeroKanbanPanelApi['attachment']>[0]
      if (attachmentPath !== undefined) {
        request = { path, board, card: card.id, action: 'detach', attachmentPath }
      } else {
        const upload = await readSelectedFile(
          file,
          t('aero.kanban.fileLimit', 'Choose a file up to 16 MB.')
        )
        if (!alive.current) {
          return
        }
        request = { path, board, card: card.id, action: 'attach', ...upload }
      }
      await window.api.aeroKanban.attachment(request)
      if (alive.current) {
        setFile(null)
        if (input.current) {
          input.current.value = ''
        }
        await onChanged()
      }
    } catch (reason) {
      if (alive.current) {
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    }
    pending.current = false
    if (alive.current) {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault()
          void run()
        }}
      >
        <Label htmlFor={field}>{t('aero.kanban.attachmentFile', 'Attachment · up to 16 MB')}</Label>
        <Input
          ref={input}
          id={field}
          type="file"
          disabled={busy}
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={busy || !file}>
          {t('aero.kanban.attachFile', 'Attach file')}
        </Button>
      </form>
      {(card.attachments ?? []).map((attachment) => (
        <div key={attachment.path} className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="break-all text-sm">{attachment.name}</span>
            <div className="flex shrink-0 gap-1">
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={previewed === attachment.path}
                onClick={() => setPreviewed(previewed === attachment.path ? null : attachment.path)}
              >
                {previewed === attachment.path
                  ? t('aero.kanban.hidePreview', 'Hide preview')
                  : t('aero.kanban.showPreview', 'Preview')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  void run(attachment.path)
                }}
              >
                {t('aero.kanban.detachFile', 'Detach')}
              </Button>
            </div>
          </div>
          {previewed === attachment.path && (
            <AeroAttachmentPreview
              path={path}
              board={board}
              card={card.id}
              attachment={attachment}
            />
          )}
          {attachment.note && (
            <p className="whitespace-pre-wrap break-words text-xs">{attachment.note}</p>
          )}
          <p className="break-all font-mono text-xs text-muted-foreground">{attachment.path}</p>
        </div>
      ))}
      {(card.attachments ?? []).length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.kanban.detachKeepsFile',
            'Detaching removes the reference and keeps the stored file.'
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

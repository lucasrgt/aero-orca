import { useEffect, useState } from 'react'
import { ExpandableMarkdownImage } from '@/components/comment-markdown/MarkdownImageLightbox'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroKanbanAttachmentPreview as Preview } from '../../../../../shared/aero/aero-kanban-panel'

type Shown =
  | { kind: 'image'; url: string }
  | Exclude<Preview, { kind: 'image' }>
  | { kind: 'error'; message: string }

/** An attachment's content, read when shown. Text is never rendered as markup. */
export function AeroAttachmentPreview({
  path,
  board,
  card,
  attachment
}: {
  path: string
  board: string
  card: string
  attachment: { name: string; path: string }
}): React.JSX.Element {
  const t = useTranslate()
  const attachmentPath = attachment.path
  const [shown, setShown] = useState<Shown | null>(null)
  useEffect(() => {
    let live = true
    let url: string | undefined
    window.api.aeroKanban.attachmentPreview({ path, board, card, attachmentPath }).then(
      (preview) => {
        if (!live) {
          return
        }
        if (preview.kind === 'image') {
          url = URL.createObjectURL(
            new Blob([new Uint8Array(preview.bytes)], { type: preview.mime })
          )
          setShown({ kind: 'image', url })
        } else {
          setShown(preview)
        }
      },
      (reason: unknown) => {
        if (live) {
          setShown({
            kind: 'error',
            message: reason instanceof Error ? reason.message : String(reason)
          })
        }
      }
    )
    return () => {
      live = false
      if (url) {
        URL.revokeObjectURL(url)
      }
    }
  }, [path, board, card, attachmentPath])
  switch (shown?.kind) {
    case undefined:
      return (
        <p role="status" className="text-xs text-muted-foreground">
          {t('aero.kanban.previewLoading', 'Loading preview…')}
        </p>
      )
    case 'image':
      return (
        <ExpandableMarkdownImage
          src={shown.url}
          alt={attachment.name}
          triggerClassName="my-0"
          className="max-h-64 max-w-full rounded-md border border-border object-contain"
          onError={() => setShown({ kind: 'unsupported' })}
        />
      )
    case 'text':
      return (
        <div className="space-y-1">
          <pre className="scrollbar-sleek max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted p-2 font-mono text-xs">
            {shown.text}
          </pre>
          {shown.truncated && (
            <p className="text-xs text-muted-foreground">
              {t('aero.kanban.previewTruncated', 'Only the first 128 KB is shown.')}
            </p>
          )}
        </div>
      )
    case 'error':
      return (
        <p role="alert" className="break-words text-sm text-destructive">
          {shown.message}
        </p>
      )
    case 'missing':
      return (
        <p className="text-xs text-muted-foreground">
          {t('aero.kanban.previewMissing', 'The stored file is no longer there.')}
        </p>
      )
    case 'unsupported':
      return (
        <p className="text-xs text-muted-foreground">
          {t('aero.kanban.previewUnsupported', 'This file has no preview.')}
        </p>
      )
  }
}

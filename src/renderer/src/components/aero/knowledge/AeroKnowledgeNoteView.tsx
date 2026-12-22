import { useCallback, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { CommentMarkdownAsync } from '@/components/comment-markdown/comment-markdown-lazy'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { useTranslate } from '@/i18n/use-translate'
import type {
  AeroKnowledgeFacet,
  AeroKnowledgeNote
} from '../../../../../shared/aero/aero-knowledge-panel'
import { AeroNoteButton } from './AeroNoteButton'
import { AeroSplitNoteWarning } from './AeroSplitNoteWarning'
import { AeroKnowledgeNoteEditor } from './AeroKnowledgeNoteEditor'
import {
  aeroDecayLabel,
  aeroLinkLabel,
  aeroNoteTypeLabel,
  aeroProvenanceLabel
} from './aero-knowledge-labels'
import { useAeroKnowledgeAction } from './use-aero-knowledge-action'
import { useAeroKnowledgeLoad } from './use-aero-knowledge-load'

function NoteFacts({ note }: { note: AeroKnowledgeNote }): React.JSX.Element {
  const t = useTranslate()
  const facts = [
    [t('aero.knowledge.cell', 'Area'), note.cell],
    [t('aero.knowledge.source', 'Source'), aeroProvenanceLabel(t, note.provenance)],
    [t('aero.knowledge.lifetime', 'Lifetime'), aeroDecayLabel(t, note.decay)],
    [t('aero.knowledge.checked', 'Last checked'), formatUiRelativeTimeFromDate(note.validated)],
    [t('aero.knowledge.updated', 'Updated'), formatUiRelativeTimeFromDate(note.updated)],
    ...(note.evidence ? [[t('aero.knowledge.evidence', 'Evidence'), note.evidence]] : [])
  ]
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      {facts.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function NoteLinks({
  note,
  onOpen
}: {
  note: AeroKnowledgeNote
  onOpen: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <section className="space-y-1 border-t border-border pt-3">
      <h3 className="text-xs font-medium text-muted-foreground">
        {t('aero.knowledge.linkCount', 'Links: {{value0}}', { value0: note.links })}
      </h3>
      <ul>
        {note.neighbors.map((neighbor) => (
          <li key={`${neighbor.direction}:${neighbor.kind}:${neighbor.origin}:${neighbor.id}`}>
            <AeroNoteButton onClick={() => onOpen(neighbor.id)}>
              <span className="text-2xs text-muted-foreground">
                {aeroLinkLabel(t, neighbor.kind, neighbor.direction)}
                {neighbor.origin === 'inferida' &&
                  ` · ${t('aero.knowledge.inferredLink', 'found in the text')}`}
              </span>
              <span className="text-xs break-words">{neighbor.title}</span>
            </AeroNoteButton>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function AeroKnowledgeNoteView({
  path,
  id,
  version,
  cells,
  onBack,
  onOpen,
  onChanged
}: {
  path: string
  id: string
  version: number
  cells: AeroKnowledgeFacet[]
  onBack: () => void
  onOpen: (id: string) => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const [editing, setEditing] = useState<AeroKnowledgeNote | null>(null)
  const { value: note, error: loadError } = useAeroKnowledgeLoad(
    id,
    version,
    useCallback(() => window.api.aeroKnowledge.read({ path, id }), [path, id])
  )
  const { busy, error, run } = useAeroKnowledgeAction()
  const stillTrue = async ({ revision }: AeroKnowledgeNote) => {
    if (await run(() => window.api.aeroKnowledge.validate({ path, id, revision }))) {
      await onChanged()
    }
  }
  const remove = async (shown: AeroKnowledgeNote) => {
    const agreed = await confirm({
      title: t('aero.knowledge.deleteTitle', 'Delete this note?'),
      description: t(
        'aero.knowledge.deleteHelp',
        'The file of “{{value0}}” is removed from the project. Agents stop seeing it.',
        { value0: shown.title }
      ),
      confirmLabel: t('aero.knowledge.delete', 'Delete'),
      confirmVariant: 'destructive'
    })
    if (
      agreed &&
      (await run(() => window.api.aeroKnowledge.remove({ path, id, revision: shown.revision })))
    ) {
      onBack()
      await onChanged()
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
        <Button size="xs" variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-4" />
          {t('aero.knowledge.back', 'Back')}
        </Button>
        {note && (
          <div className="ml-auto flex flex-wrap gap-1">
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void stillTrue(note)}
            >
              {t('aero.knowledge.stillTrue', 'Still true')}
            </Button>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => setEditing(note)}>
              {t('aero.knowledge.edit', 'Edit')}
            </Button>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void remove(note)}>
              {t('aero.knowledge.delete', 'Delete')}
            </Button>
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 scrollbar-sleek">
        {(error ?? loadError) && (
          <p role="alert" className="text-sm break-words text-destructive">
            {error ?? loadError}
          </p>
        )}
        {note === undefined && !loadError && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('aero.knowledge.loading', 'Loading notes…')}
          </p>
        )}
        {note === null && (
          <p className="text-sm text-muted-foreground">
            {t('aero.knowledge.gone', 'This note no longer exists.')}
          </p>
        )}
        {note && note.splitFiles.length > 0 && <AeroSplitNoteWarning files={note.splitFiles} />}
        {note && (
          <>
            <h2 className="text-sm font-medium break-words">{note.title}</h2>
            <div className="flex flex-wrap gap-1">
              <Badge variant="compactOutline">{aeroNoteTypeLabel(t, note.type)}</Badge>
              {note.stale && !note.retired && (
                <Badge variant="compactWarning">{t('aero.knowledge.stale', 'Check again')}</Badge>
              )}
              {note.retired && (
                <Badge variant="compactOutline">{t('aero.knowledge.retired', 'Replaced')}</Badge>
              )}
              {note.tags.map((tag) => (
                <Badge key={tag} variant="compactMuted">
                  {tag}
                </Badge>
              ))}
            </div>
            <NoteFacts note={note} />
            <CommentMarkdownAsync
              content={note.body}
              variant="document"
              className="border-t border-border pt-3 text-sm break-words"
            />
            {note.neighbors.length > 0 && <NoteLinks note={note} onOpen={onOpen} />}
          </>
        )}
      </div>
      {editing && (
        <AeroKnowledgeNoteEditor
          path={path}
          note={editing}
          cells={cells}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null)
            await onChanged()
          }}
        />
      )}
    </div>
  )
}

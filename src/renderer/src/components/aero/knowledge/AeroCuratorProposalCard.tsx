import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { AeroCuratorCard } from '../../../../../shared/aero/aero-curator'
import { aeroLinkLabel, aeroNoteTypeLabel, aeroProvenanceLabel } from './aero-knowledge-labels'

function actionLabel(t: Translate, card: AeroCuratorCard): string {
  switch (card.change.op) {
    case 'create':
      return t('aero.knowledge.curator.create', 'New note')
    case 'update':
      return t('aero.knowledge.curator.update', 'Rewrite a note')
    case 'validate':
      return t('aero.knowledge.curator.validate', 'Mark as still true')
    case 'link':
      return t('aero.knowledge.curator.link', 'Link two notes')
  }
}

function NoteText({ children }: { children: string }): React.JSX.Element {
  return (
    <p className="max-h-60 overflow-y-auto rounded-md bg-muted p-2 text-xs break-words whitespace-pre-wrap scrollbar-sleek">
      {children}
    </p>
  )
}

function ProposedChange({ card }: { card: AeroCuratorCard }): React.JSX.Element {
  const t = useTranslate()
  const { change, note, other } = card
  const gone = t('aero.knowledge.gone', 'This note no longer exists.')
  if (change.op === 'link') {
    return (
      <p className="text-sm break-words">
        {note?.title ?? gone}
        <span className="block text-xs text-muted-foreground">
          {aeroLinkLabel(t, change.kind, 'out')}
        </span>
        {other?.title ?? gone}
      </p>
    )
  }
  if (change.op === 'validate') {
    return (
      <>
        <p className="text-sm font-medium break-words">{note?.title ?? gone}</p>
        {note && <NoteText>{note.body}</NoteText>}
      </>
    )
  }
  const { draft } = change
  return (
    <>
      <p className="text-sm font-medium break-words">{draft.title}</p>
      <p className="text-2xs break-words text-muted-foreground">
        <span className="font-mono">{draft.cell}</span> · {aeroNoteTypeLabel(t, draft.type)} ·{' '}
        {aeroProvenanceLabel(t, draft.provenance)}
        {draft.tags.length > 0 && ` · ${draft.tags.join(', ')}`}
        {draft.evidence && ` · ${draft.evidence}`}
      </p>
      <NoteText>{draft.body}</NoteText>
      {change.op === 'update' && note && (
        <details className="text-xs text-muted-foreground">
          <summary>{t('aero.knowledge.curator.before', 'Text it replaces')}</summary>
          <div className="mt-1 space-y-1">
            {note.title !== draft.title && <p className="break-words">{note.title}</p>}
            <NoteText>{note.body}</NoteText>
          </div>
        </details>
      )}
    </>
  )
}

export function AeroCuratorProposalCard({
  card,
  busy,
  onDecide
}: {
  card: AeroCuratorCard
  busy: boolean
  onDecide: (accept: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <li className="space-y-2 rounded-md border border-border p-2">
      <Badge variant="compactOutline">{actionLabel(t, card)}</Badge>
      <ProposedChange card={card} />
      {card.outdated && (
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.knowledge.curator.outdated',
            'The note changed after this was proposed, so it can only be dismissed.'
          )}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => onDecide(false)}>
          {t('aero.knowledge.curator.dismiss', 'Dismiss')}
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={busy || card.outdated}
          onClick={() => onDecide(true)}
        >
          {t('aero.knowledge.curator.accept', 'Accept')}
        </Button>
      </div>
    </li>
  )
}

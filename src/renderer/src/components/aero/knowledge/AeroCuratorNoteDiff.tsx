import { diffLines } from 'diff'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { AeroCuratorNoteView } from '../../../../../shared/aero/aero-curator'
import { aeroNoteTypeLabel, aeroProvenanceLabel } from './aero-knowledge-labels'

function noteLines(t: Translate, note: AeroCuratorNoteView): string {
  const facts = [
    [t('aero.knowledge.noteTitle', 'Title'), note.title],
    [t('aero.knowledge.filterType', 'Type'), aeroNoteTypeLabel(t, note.type)],
    [t('aero.knowledge.source', 'Source'), aeroProvenanceLabel(t, note.provenance)],
    [t('aero.knowledge.curator.tags', 'Tags'), note.tags.join(', ') || '—'],
    [t('aero.knowledge.evidence', 'Evidence'), note.evidence || '—']
  ]
  return `${facts.map(([name, value]) => `${name}: ${value}`).join('\n')}\n\n${note.body.trim()}\n`.replaceAll(
    '\r\n',
    '\n'
  )
}

function diffParts(before: string, after: string) {
  let line = 0
  return diffLines(before, after).map((part) => {
    line += part.count
    return { ...part, id: `line-${line}` }
  })
}

/** The whole note line by line, with what accepting removes and adds. */
export function AeroCuratorNoteDiff({
  before,
  after
}: {
  before: AeroCuratorNoteView
  after: AeroCuratorNoteView
}): React.JSX.Element {
  const t = useTranslate()
  const parts = diffParts(noteLines(t, before), noteLines(t, after))
  return (
    <div className="max-h-80 overflow-y-auto rounded-md border border-border py-1 text-xs scrollbar-sleek">
      {parts.map((part) => (
        <div
          key={part.id}
          className={cn(
            'flex gap-2 px-2',
            part.added && 'bg-[var(--diff-added-background)]',
            part.removed && 'bg-[var(--diff-removed-background)]'
          )}
        >
          <span aria-hidden="true" className="w-2 shrink-0 font-mono text-muted-foreground">
            {part.added ? '+' : part.removed ? '-' : ''}
          </span>
          <p className="min-w-0 flex-1 break-words whitespace-pre-wrap">
            {(part.added || part.removed) && (
              <span className="sr-only">
                {part.added
                  ? t('aero.knowledge.curator.added', 'Added:')
                  : t('aero.knowledge.curator.removed', 'Removed:')}{' '}
              </span>
            )}
            {part.value.replace(/\n$/, '')}
          </p>
        </div>
      ))}
    </div>
  )
}

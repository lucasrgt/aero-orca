import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroKnowledgeRow } from '../../../../../shared/aero/aero-knowledge-panel'
import { AeroKnowledgeFilters } from './AeroKnowledgeFilters'
import { AeroKnowledgeNoteEditor } from './AeroKnowledgeNoteEditor'
import { aeroNoteTypeLabel, aeroProvenanceLabel } from './aero-knowledge-labels'
import type { useAeroKnowledge } from './use-aero-knowledge'

function NoteRow({
  row,
  onOpen
}: {
  row: AeroKnowledgeRow
  onOpen: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <li>
      <Button
        variant="ghost-inset"
        className="h-auto w-full flex-col items-start gap-1 px-2 py-2 text-left font-normal whitespace-normal"
        onClick={() => onOpen(row.id)}
      >
        <span className="line-clamp-2 text-sm font-medium break-words">{row.title}</span>
        <span className="w-full truncate font-mono text-2xs text-muted-foreground">{row.cell}</span>
        <span className="flex flex-wrap items-center gap-1 text-2xs text-muted-foreground">
          <Badge variant="compactMuted">{aeroNoteTypeLabel(t, row.type)}</Badge>
          {row.stale && !row.retired && (
            <Badge variant="compactWarning">{t('aero.knowledge.stale', 'Check again')}</Badge>
          )}
          {row.retired && (
            <Badge variant="compactOutline">{t('aero.knowledge.retired', 'Replaced')}</Badge>
          )}
          <span>
            {aeroProvenanceLabel(t, row.provenance)} · {formatUiRelativeTimeFromDate(row.updated)}
            {row.links > 0 &&
              ` · ${t('aero.knowledge.linkCount', 'Links: {{value0}}', { value0: row.links })}`}
          </span>
        </span>
      </Button>
    </li>
  )
}

export function AeroKnowledgeNotes({
  path,
  knowledge,
  onOpen
}: {
  path: string
  knowledge: ReturnType<typeof useAeroKnowledge>
  onOpen: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [creating, setCreating] = useState(false)
  const { filter, changeFilter, list, error, refresh } = knowledge
  return (
    <>
      <div className="space-y-2 border-b border-border p-3">
        <div className="flex gap-2">
          <Input
            type="search"
            className="h-8"
            value={filter.q}
            maxLength={1000}
            placeholder={t('aero.knowledge.search', 'Search notes')}
            aria-label={t('aero.knowledge.search', 'Search notes')}
            onChange={(event) => changeFilter({ q: event.target.value })}
          />
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            <Plus className="size-4" />
            {t('aero.knowledge.newNote', 'New note')}
          </Button>
        </div>
        <AeroKnowledgeFilters filter={filter} list={list} onChange={changeFilter} />
        {list && (
          <p role="status" className="text-xs text-muted-foreground">
            {list.matched > list.rows.length
              ? t(
                  'aero.knowledge.showingFirst',
                  'Showing the first {{value0}} of {{value1}}. Search or filter to narrow it.',
                  { value0: list.rows.length, value1: list.matched }
                )
              : t('aero.knowledge.showing', '{{value0}} of {{value1}} notes', {
                  value0: list.matched,
                  value1: list.total
                })}
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1 scrollbar-sleek">
        {error && (
          <p role="alert" className="p-2 text-sm break-words text-destructive">
            {t('aero.knowledge.loadError', 'Could not read the notes: {{value0}}', {
              value0: error
            })}
          </p>
        )}
        {!list && !error && (
          <p role="status" className="p-2 text-sm text-muted-foreground">
            {t('aero.knowledge.loading', 'Loading notes…')}
          </p>
        )}
        {list && list.total === 0 && !error && (
          <p className="p-2 text-sm text-muted-foreground">
            {t(
              'aero.knowledge.empty',
              'No notes yet. Agents save what they learn about this project here, and you can write the first one.'
            )}
          </p>
        )}
        {list && list.total > 0 && list.matched === 0 && (
          <p className="p-2 text-sm text-muted-foreground">
            {t('aero.knowledge.noMatch', 'No note matches this search.')}
          </p>
        )}
        <ul>
          {list?.rows.map((row) => (
            <NoteRow key={row.id} row={row} onOpen={onOpen} />
          ))}
        </ul>
        {list && list.unreadable.length > 0 && (
          <details className="p-2 text-xs text-muted-foreground">
            <summary>
              {t('aero.knowledge.unreadable', 'Files that could not be read: {{value0}}', {
                value0: list.unreadable.length
              })}
            </summary>
            <ul className="mt-1 space-y-1">
              {list.unreadable.map((issue) => (
                <li key={issue.path} className="break-all">
                  <span className="font-mono">{issue.path}</span> · {issue.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {creating && (
        <AeroKnowledgeNoteEditor
          path={path}
          cells={list?.cells ?? []}
          onClose={() => setCreating(false)}
          onSaved={async (id) => {
            setCreating(false)
            await refresh()
            onOpen(id)
          }}
        />
      )}
    </>
  )
}

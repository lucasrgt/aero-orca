import { useState } from 'react'
import { List, Plus, Waypoints } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/class-names'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroKnowledgeRow } from '../../../../../shared/aero/aero-knowledge-panel'
import { AeroKnowledgeFilters } from './AeroKnowledgeFilters'
import { AeroNoteButton } from './AeroNoteButton'
import { AeroKnowledgeMap } from './AeroKnowledgeMap'
import { AeroKnowledgeNoteEditor } from './AeroKnowledgeNoteEditor'
import { aeroNoteTypeLabel, aeroProvenanceLabel } from './aero-knowledge-labels'
import { useAeroKnowledgeLens } from './aero-knowledge-lens'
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
      <AeroNoteButton onClick={() => onOpen(row.id)}>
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
      </AeroNoteButton>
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
  const [lens, setLens] = useAeroKnowledgeLens()
  const { filter, changeFilter, list, error, refresh } = knowledge
  const onMap = lens === 'map' && list !== null && list.rows.length > 0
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
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            aria-label={t('aero.knowledge.lens', 'Show notes as')}
            value={lens}
            onValueChange={(next) => {
              if (next) {
                setLens(next === 'map' ? 'map' : 'list')
              }
            }}
          >
            <ToggleGroupItem value="list" aria-label={t('aero.knowledge.lensList', 'List')}>
              <List />
            </ToggleGroupItem>
            <ToggleGroupItem value="map" aria-label={t('aero.knowledge.lensMap', 'Map')}>
              <Waypoints />
            </ToggleGroupItem>
          </ToggleGroup>
          <Button size="sm" variant="outline" disabled={!list} onClick={() => setCreating(true)}>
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
      {onMap && (
        <AeroKnowledgeMap
          // A new filter starts from the whole map; a file refresh keeps the view.
          key={JSON.stringify(filter)}
          rows={list.rows}
          edges={list.edges}
          onOpen={onOpen}
        />
      )}
      <div
        className={cn(
          'overflow-y-auto scrollbar-sleek',
          onMap ? 'max-h-32 shrink-0 empty:hidden' : 'min-h-0 flex-1 p-1'
        )}
      >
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
        {!onMap && (
          <ul>
            {list?.rows.map((row) => (
              <NoteRow key={row.id} row={row} onOpen={onOpen} />
            ))}
          </ul>
        )}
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

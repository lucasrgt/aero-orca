import { Button } from '@/components/ui/button'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { useTranslate } from '@/i18n/use-translate'
import { useCallback } from 'react'
import { AeroNoteButton } from './AeroNoteButton'
import { AeroSplitNoteWarning } from './AeroSplitNoteWarning'
import { AeroCuratorSection } from './AeroCuratorSection'
import type { AeroCuratorControls } from './use-aero-curator'
import { useAeroKnowledgeAction } from './use-aero-knowledge-action'
import { useAeroKnowledgeLoad } from './use-aero-knowledge-load'

/** Notes past their lifetime and same-title duplicates; every change is one the owner clicks. */
export function AeroKnowledgeReview({
  path,
  version,
  curator,
  onOpen,
  onChanged
}: {
  path: string
  version: number
  curator: AeroCuratorControls
  onOpen: (id: string) => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const { value: review, error: loadError } = useAeroKnowledgeLoad(
    path,
    version,
    useCallback(() => window.api.aeroKnowledge.review({ path }), [path])
  )
  const { busy, error, run } = useAeroKnowledgeAction()
  const act = async (change: () => Promise<unknown>) => {
    if (await run(change)) {
      await onChanged()
    }
  }
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 scrollbar-sleek">
      <div className="border-b border-border pb-3">
        <AeroCuratorSection path={path} curator={curator} onChanged={onChanged} />
      </div>
      {(error ?? loadError) && (
        <p role="alert" className="text-sm break-words text-destructive">
          {error ?? loadError}
        </p>
      )}
      {!review && !loadError && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('aero.knowledge.loading', 'Loading notes…')}
        </p>
      )}
      {review && (
        <>
          <p className="text-xs text-muted-foreground">
            {t(
              'aero.knowledge.health',
              'Notes: {{value0}} · to check: {{value1}} · repeated: {{value2}} · without links: {{value3}}',
              {
                value0: review.notes,
                value1: review.staleTotal,
                value2: review.duplicatesTotal,
                value3: review.unlinked
              }
            )}
          </p>
          {review.split.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium">
                {t('aero.knowledge.splitTitle', 'Left in more than one file')}
              </h3>
              <ul className="space-y-2">
                {review.split.map((note) => (
                  <li key={note.id} className="space-y-1 rounded-md border border-border p-2">
                    <AeroNoteButton onClick={() => onOpen(note.id)}>{note.title}</AeroNoteButton>
                    <AeroSplitNoteWarning files={note.files} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {review.staleTotal + review.duplicatesTotal + review.split.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t('aero.knowledge.reviewEmpty', 'Nothing needs your review.')}
            </p>
          )}
          {review.stale.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium">
                {t('aero.knowledge.staleTitle', 'Is this still true?')}
              </h3>
              <ul className="space-y-2">
                {review.stale.map((note) => (
                  <li key={note.id} className="rounded-md border border-border p-2">
                    <AeroNoteButton onClick={() => onOpen(note.id)}>{note.title}</AeroNoteButton>
                    <div className="flex items-center gap-2 px-2">
                      <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                        {note.cell} · {formatUiRelativeTimeFromDate(note.validated)}
                      </span>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void act(() =>
                            window.api.aeroKnowledge.validate({
                              path,
                              id: note.id,
                              revision: note.revision
                            })
                          )
                        }
                      >
                        {t('aero.knowledge.stillTrue', 'Still true')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              {review.staleTotal > review.stale.length && (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'aero.knowledge.staleMore',
                    'These are the {{value0}} checked longest ago; the rest follow as you go.',
                    { value0: review.stale.length }
                  )}
                </p>
              )}
            </section>
          )}
          {review.duplicates.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium">
                {t('aero.knowledge.duplicatesTitle', 'Same title, same area')}
              </h3>
              <p className="text-xs text-muted-foreground">
                {t(
                  'aero.knowledge.duplicatesHelp',
                  'Keep one and the others are marked as replaced. Nothing is deleted.'
                )}
              </p>
              <ul className="space-y-2">
                {review.duplicates.map((group) => (
                  <li
                    key={group.notes[0].id}
                    className="space-y-1 rounded-md border border-border p-2"
                  >
                    <span className="block truncate px-2 font-mono text-2xs text-muted-foreground">
                      {group.cell}
                    </span>
                    {group.notes.map((note) => (
                      <div key={note.id} className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <AeroNoteButton onClick={() => onOpen(note.id)}>
                            {note.title}
                          </AeroNoteButton>
                          <span className="block px-2 text-2xs text-muted-foreground">
                            {formatUiRelativeTimeFromDate(note.updated)}
                          </span>
                        </div>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void act(() =>
                              window.api.aeroKnowledge.retire({
                                path,
                                keep: note.id,
                                others: group.notes
                                  .filter((other) => other.id !== note.id)
                                  .map((other) => other.id)
                              })
                            )
                          }
                        >
                          {t('aero.knowledge.keepThis', 'Keep this')}
                        </Button>
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}

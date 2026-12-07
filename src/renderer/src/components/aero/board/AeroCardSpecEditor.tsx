import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { aeroAssumptionsFor } from '../../../../../shared/aero/aero-kanban-assumptions'
import type { AeroKanbanPanelCard } from '../../../../../shared/aero/aero-kanban-panel'

type Criterion = { id: string; given: string; when: string; then: string }
type Draft = { story: string; acceptance: Criterion[] }
const MAX_CRITERIA = 6

/** A stable key per shown criterion, also when a spec repeats the same criterion. */
function keyedCriteria(
  list: readonly { given: string; when: string; then: string }[]
): { given: string; when: string; then: string; key: string }[] {
  const seen = new Map<string, number>()
  return list.map((criterion) => {
    const text = JSON.stringify([criterion.given, criterion.when, criterion['then']])
    const count = (seen.get(text) ?? 0) + 1
    seen.set(text, count)
    return { ...criterion, key: `${text}#${count}` }
  })
}

export function AeroCardSpecEditor({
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
  const t = useTranslate(),
    locale = useIntlLocale()
  const storyField = useId()
  const criterionLabels = {
    given: t('aero.kanban.given', 'Given'),
    when: t('aero.kanban.when', 'when'),
    // oxlint-disable-next-line unicorn/no-thenable -- SAFETY: Given/When/Then is the persisted acceptance schema.
    then: t('aero.kanban.then', 'then')
  }
  const alive = useRef(true)
  const pending = useRef(false)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<Draft>({ story: '', acceptance: [] })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  function beginEdit() {
    setDraft({
      story: card.spec?.story ?? '',
      acceptance:
        card.spec?.acceptance.map((criterion) => ({
          id: createNonSecureContextUuid(),
          ...criterion
        })) ?? []
    })
    setError(null)
    setOpen(true)
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) {
      return
    }
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      await window.api.aeroKanban.saveSpec({
        path,
        board,
        card: card.id,
        story: draft.story,
        acceptance: draft.acceptance.map(({ id: _id, ...criterion }) => criterion)
      })
      if (alive.current) {
        await onChanged()
      }
      if (alive.current) {
        setOpen(false)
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

  function updateCriterion(index: number, field: keyof Criterion, value: string) {
    setDraft((current) => ({
      ...current,
      acceptance: current.acceptance.map((criterion, currentIndex) =>
        currentIndex === index ? { ...criterion, [field]: value } : criterion
      )
    }))
  }

  return (
    <section className="space-y-2 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium">{t('aero.kanban.specification', 'Specification')}</h4>
        <Button size="sm" variant="outline" onClick={beginEdit}>
          {card.spec
            ? t('aero.kanban.editSpec', 'Edit specification')
            : t('aero.kanban.writeSpec', 'Write specification')}
        </Button>
      </div>
      {card.spec ? (
        <p className="text-xs text-muted-foreground">
          {card.spec.edited
            ? t('aero.kanban.specByUser', 'Written by you. A triage keeps it.')
            : t(
                'aero.kanban.specProposed',
                'Proposed by the triage. Edit it to make it yours; a later triage then keeps it.'
              )}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t('aero.kanban.noSpec', 'No specification yet. A triage proposes one.')}
        </p>
      )}
      {card.spec?.story && (
        <p className="whitespace-pre-wrap break-words text-sm">{card.spec.story}</p>
      )}
      {keyedCriteria(card.spec?.acceptance ?? []).map((criterion, index) => (
        <p key={criterion.key} className="whitespace-pre-wrap break-words text-xs">
          {t('aero.kanban.criterionNumber', 'Criterion {{number}}', { number: index + 1 })}:{' '}
          {t('aero.kanban.given', 'Given')} {criterion.given}, {t('aero.kanban.when', 'when')}{' '}
          {criterion.when}, {t('aero.kanban.then', 'then')} {criterion.then}
        </p>
      ))}
      {card.spec && card.spec.assumptions.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium">
            {t('aero.kanban.assumptions', 'Decided by the triage (a run follows these)')}
          </p>
          <ul className="list-disc space-y-1 pl-4 text-xs">
            {aeroAssumptionsFor(card.spec, locale).map((assumption) => (
              <li key={assumption} className="break-words">
                {assumption}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) {
            setOpen(next)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('aero.kanban.editSpecTitle', 'Edit card specification')}</DialogTitle>
          </DialogHeader>
          <form className="space-y-3" onSubmit={(event) => void save(event)}>
            <Label htmlFor={storyField}>
              {t('aero.kanban.userStory', 'User story · up to 600 characters')}
            </Label>
            <Textarea
              id={storyField}
              value={draft.story}
              maxLength={600}
              onChange={(event) =>
                setDraft((current) => ({ ...current, story: event.target.value }))
              }
              disabled={busy}
            />
            <div className="space-y-3">
              {draft.acceptance.map((criterion, index) => (
                <fieldset key={criterion.id} className="space-y-2 border border-border p-3">
                  <legend className="px-1 text-xs font-medium">
                    {t('aero.kanban.criterionNumber', 'Criterion {{number}}', {
                      number: index + 1
                    })}
                  </legend>
                  {(['given', 'when', 'then'] as const).map((field) => (
                    <Label key={field} className="block">
                      <span>{criterionLabels[field]}</span>
                      <Textarea
                        value={criterion[field]}
                        maxLength={400}
                        onChange={(event) => updateCriterion(index, field, event.target.value)}
                        disabled={busy}
                      />
                    </Label>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        acceptance: current.acceptance.filter(
                          (_, currentIndex) => currentIndex !== index
                        )
                      }))
                    }
                  >
                    {t('aero.kanban.removeCriterion', 'Remove criterion')}
                  </Button>
                </fieldset>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || draft.acceptance.length >= MAX_CRITERIA}
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    acceptance: [
                      ...current.acceptance,
                      {
                        id: createNonSecureContextUuid(),
                        given: '',
                        when: '',
                        // oxlint-disable-next-line unicorn/no-thenable -- SAFETY: Given/When/Then is the persisted card schema.
                        then: ''
                      }
                    ]
                  }))
                }
              >
                {t('aero.kanban.addCriterion', 'Add acceptance criterion')}
              </Button>
              <Button type="submit" disabled={busy}>
                {t('aero.kanban.save', 'Save')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                {t('aero.kanban.cancel', 'Cancel')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'aero.kanban.specAffectsReadiness',
                'Your spec counts as card text: saving it makes the current readiness stale until the card is triaged again. Save it empty to drop it.'
              )}
            </p>
            {error && (
              <p role="alert" className="break-words text-sm text-destructive">
                {error}
              </p>
            )}
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}

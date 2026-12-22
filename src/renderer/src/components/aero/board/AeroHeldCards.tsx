import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroHeldCard } from '../../../../../shared/aero/aero-autopilot-dispatch'
import { AeroFactRow } from '../unattended/AeroFactRow'

function nameOf(t: ReturnType<typeof useTranslate>, key: string): string | null {
  if (key === 'desc') {
    return t('aero.dispatch.cardDescription', 'Description')
  }
  if (key === 'spec.story') {
    return t('aero.dispatch.cardStory', 'Story')
  }
  const [, number, part] = /^spec\.acceptance\.(\d+)\.(given|when|then)$/.exec(key) ?? []
  if (!part) {
    return null
  }
  const label =
    part === 'given'
      ? t('aero.kanban.given', 'Given')
      : part === 'when'
        ? t('aero.kanban.when', 'when')
        : t('aero.kanban.then', 'then')
  return `${t('aero.kanban.criterionNumber', 'Criterion {{number}}', { number })}: ${label}`
}

/** Ready cards wait here, with everything they say, until the owner lets that exact text run. */
export function AeroHeldCards({
  held,
  saving,
  onConfirm
}: {
  held: AeroHeldCard[]
  saving: boolean
  onConfirm: (cards: AeroHeldCard[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-2">
      <p className="text-xs">
        {t(
          'aero.dispatch.heldTitle',
          'These ready cards wait for you. Read each one: exactly this text will run.'
        )}
      </p>
      <ul className="max-h-96 space-y-2 overflow-auto scrollbar-sleek">
        {held.map((card) => {
          const rows = card.facts
            .filter(({ key }) => key !== 'title')
            .map((fact) => ({ ...fact, name: nameOf(t, fact.key) }))
          return (
            <li
              key={`${card.card}@${card.fingerprint}`}
              className="space-y-1.5 rounded-md border border-border p-2"
            >
              <div className="flex items-start justify-between gap-2">
                <h4 className="min-w-0 text-xs font-medium [overflow-wrap:anywhere]">
                  {card.title}
                </h4>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  aria-label={t('aero.dispatch.confirmCardNamed', 'Let “{{title}}” run', {
                    title: card.title
                  })}
                  onClick={() => onConfirm([card])}
                >
                  {t('aero.dispatch.confirmCard', 'Let it run')}
                </Button>
              </div>
              <dl className="space-y-1 text-xs">
                {[...rows.filter(({ name }) => name), ...rows.filter(({ name }) => !name)].map(
                  ({ key, name, value }) => (
                    <AeroFactRow key={key} name={name ?? key} code={name === null}>
                      {value}
                    </AeroFactRow>
                  )
                )}
              </dl>
            </li>
          )
        })}
      </ul>
      {held.length > 1 && (
        <Button size="sm" variant="outline" disabled={saving} onClick={() => onConfirm(held)}>
          {t('aero.dispatch.confirmAll', 'Let all of these run')}
        </Button>
      )}
    </div>
  )
}

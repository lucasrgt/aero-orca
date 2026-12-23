import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroHeldCard } from '../../../../../shared/aero/aero-autopilot-dispatch'
import { AeroCardFacts } from './AeroCardFacts'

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
        {held.map((card) => (
          <li
            key={`${card.card}@${card.fingerprint}`}
            className="space-y-1.5 rounded-md border border-border p-2"
          >
            <div className="flex items-start justify-between gap-2">
              <h4 className="min-w-0 text-xs font-medium [overflow-wrap:anywhere]">{card.title}</h4>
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
            <AeroCardFacts facts={card.facts} />
          </li>
        ))}
      </ul>
      {held.length > 1 && (
        <Button size="sm" variant="outline" disabled={saving} onClick={() => onConfirm(held)}>
          {t('aero.dispatch.confirmAll', 'Let all of these run')}
        </Button>
      )}
    </div>
  )
}

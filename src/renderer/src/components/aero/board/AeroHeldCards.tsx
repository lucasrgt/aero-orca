import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroDispatchStatus } from '../../../../../shared/aero/aero-autopilot-dispatch'

type HeldCards = NonNullable<AeroDispatchStatus['held']>

/** Cards an unattended agent could have written wait here for the owner. */
export function AeroHeldCards({
  held,
  saving,
  onConfirm
}: {
  held: HeldCards
  saving: boolean
  onConfirm: (cards: HeldCards) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-2">
      <p className="text-xs">
        {t(
          'aero.dispatch.heldTitle',
          'These cards became ready or changed while an agent was running. Open each one, then let it run:'
        )}
      </p>
      <ul className="space-y-1">
        {held.map((card) => (
          <li key={card.card} className="flex items-center justify-between gap-2">
            <span className="min-w-0 text-xs [overflow-wrap:anywhere]">{card.title}</span>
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
          </li>
        ))}
      </ul>
    </div>
  )
}

import { useEffect, useId, useRef, useState } from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  AERO_CARD_EFFORTS,
  type AeroCardEffort as Effort
} from '../../../../../shared/aero/aero-autopilot-effort'
import { isAeroAutopilotRunUnsettled } from '../../../../../shared/aero/aero-autopilot-run'
import type { AeroKanbanPanelCard } from '../../../../../shared/aero/aero-kanban-panel'

export function aeroCardEffortName(t: Translate, effort: Effort): string {
  switch (effort) {
    case 'auto':
      return t('aero.effort.auto', 'Auto')
    case 'low':
      return t('aero.effort.low', 'Low')
    case 'medium':
      return t('aero.effort.medium', 'Medium')
    case 'high':
      return t('aero.effort.high', 'High')
    case 'xhigh':
      return t('aero.effort.xhigh', 'Extra high')
  }
}

/** How hard Autopilot thinks on this card. The time and cost limits of a run stay as they are. */
export function AeroCardEffort({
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
    id = useId(),
    alive = useRef(true)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  async function choose(value: string) {
    const effort = AERO_CARD_EFFORTS.find((known) => known === value)
    if (!effort || busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await window.api.aeroKanban.setEffort({ path, board, card: card.id, effort })
      await onChanged()
    } catch (reason) {
      if (alive.current) {
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    }
    if (alive.current) {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id} variant="settings">
          {t('aero.effort.title', 'Autopilot effort')}
        </Label>
        <Select
          value={card.effort ?? 'auto'}
          disabled={busy || isAeroAutopilotRunUnsettled(card.autopilotRun)}
          onValueChange={(value) => void choose(value)}
        >
          <SelectTrigger id={id} size="xs" aria-describedby={`${id}-help`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AERO_CARD_EFFORTS.map((effort) => (
              <SelectItem key={effort} value={effort}>
                {aeroCardEffortName(t, effort)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {t(
          'aero.effort.help',
          'Auto uses Medium for low-risk cards and High for the others. The time and cost limits stay the same. After a change, an automatic run asks you to confirm the card again.'
        )}
      </p>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

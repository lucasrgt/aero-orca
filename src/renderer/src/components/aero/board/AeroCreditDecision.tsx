import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import {
  AERO_DECISION_NOTE_MAX,
  type AeroDecisionInput,
  type AeroPendingDecision
} from '../../../../../shared/aero/aero-decisions'

/** The `datetime-local` value of an instant, in local time to the minute. */
function localDateTime(at: number): string {
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function AeroCreditDecision({
  item,
  busy,
  onDecide
}: {
  item: Extract<AeroPendingDecision, { kind: 'credit' }>
  busy: boolean
  onDecide: (decision: AeroDecisionInput) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate(),
    id = useId(),
    dateTime = uiDateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' })
  // The shown default is only a hint: unless edited, the default block is computed when approving.
  const [until, setUntil] = useState<string | null>(null),
    [comment, setComment] = useState('')
  const chosen = until === null ? null : Date.parse(until)
  // The main side caps the block at the reset and refuses a past time.
  const invalid = chosen !== null && !Number.isFinite(chosen)
  const request = { reset: item.reset, day: item.day }
  return (
    <SecuritySurface>
      <div className="space-y-2">
        <p className="text-xs">
          {t(
            'aero.decisions.creditAsk',
            'Autonomy is outside its credit windows. A work block applies to every authorized project until the time below.'
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.decisions.creditReset',
            'The block ends at the quota reset at the latest: {{time}}',
            {
              time: dateTime.format(item.reset)
            }
          )}
        </p>
        <Label variant="settings" htmlFor={`${id}-until`}>
          {t('aero.decisions.creditUntil', 'Work until')}
        </Label>
        <Input
          id={`${id}-until`}
          type="datetime-local"
          value={until ?? localDateTime(item.defaultUntil)}
          max={localDateTime(item.reset)}
          aria-invalid={invalid}
          disabled={busy}
          onChange={(event) => setUntil(event.target.value)}
        />
        <Label variant="settings" htmlFor={`${id}-comment`}>
          {t('aero.decisions.comment', 'Comment (optional)')}
        </Label>
        <Input
          id={`${id}-comment`}
          value={comment}
          maxLength={AERO_DECISION_NOTE_MAX}
          disabled={busy}
          onChange={(event) => setComment(event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy || invalid}
            onClick={() => {
              void onDecide({
                kind: 'credit',
                ...request,
                choice: 'approve',
                until: chosen,
                comment
              })
            }}
          >
            {t('aero.decisions.creditApprove', 'Approve work block')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              void onDecide({ kind: 'credit', ...request, choice: 'deny', until: null, comment })
            }}
          >
            {t('aero.decisions.creditDeny', 'Deny for today')}
          </Button>
        </div>
      </div>
    </SecuritySurface>
  )
}

import { useState } from 'react'
import type React from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { AERO_OPENER_MAX_TIMES } from '../../../../../shared/aero/aero-window-opener'

/** The next free hour after the last time, five hours on when that one is free. */
function nextTime(times: readonly string[]): string {
  const last = Number(times.at(-1)?.slice(0, 2) ?? 1)
  const hours = [5, ...Array.from({ length: 24 }, (_, index) => index + 1)]
  const free = hours
    .map((step) => `${String((last + step) % 24).padStart(2, '0')}:00`)
    .find((time) => !times.includes(time))
  return free ?? '00:00'
}

export function AeroWindowOpenerTimes({
  times,
  disabled,
  onChange
}: {
  times: readonly string[]
  disabled: boolean
  onChange: (times: string[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState<{ index: number; value: string } | null>(null)
  const commit = () => {
    // An empty or repeated time goes back to the saved one.
    if (draft && /^\d\d:\d\d$/.test(draft.value) && !times.includes(draft.value)) {
      onChange(times.map((time, index) => (index === draft.index ? draft.value : time)).toSorted())
    }
    setDraft(null)
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {times.map((time, index) => (
        <div key={time} className="flex items-center gap-0.5">
          <Input
            type="time"
            className="w-28"
            aria-label={t('aero.windowOpener.timeLabel', 'Time {{position}}', {
              position: index + 1
            })}
            value={draft?.index === index ? draft.value : time}
            disabled={disabled}
            onChange={(event) => setDraft({ index, value: event.target.value })}
            onBlur={commit}
          />
          {times.length > 1 && (
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={disabled}
              aria-label={t('aero.windowOpener.removeTime', 'Remove {{time}}', { time })}
              onClick={() => onChange(times.filter((other) => other !== time))}
            >
              <X />
            </Button>
          )}
        </div>
      ))}
      {times.length < AERO_OPENER_MAX_TIMES && (
        <Button
          size="xs"
          variant="outline"
          disabled={disabled}
          onClick={() => onChange([...times, nextTime(times)].toSorted())}
        >
          <Plus />
          {t('aero.windowOpener.addTime', 'Add time')}
        </Button>
      )}
    </div>
  )
}

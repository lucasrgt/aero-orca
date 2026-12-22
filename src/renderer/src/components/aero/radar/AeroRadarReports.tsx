import { useCallback, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { AeroNoteButton } from '../knowledge/AeroNoteButton'
import { useAeroKnowledgeLoad } from '../knowledge/use-aero-knowledge-load'

function Report({
  day,
  version,
  onBack
}: {
  day: string
  version: number
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { value, error } = useAeroKnowledgeLoad(
    day,
    version,
    useCallback(() => window.api.aeroRadar.report(day), [day])
  )
  return (
    <div className="space-y-3">
      <Button size="xs" variant="ghost" onClick={onBack}>
        <ArrowLeft className="size-4" />
        {t('aero.radar.back', 'Back')}
      </Button>
      {error && (
        <p role="alert" className="text-sm break-words text-destructive">
          {error}
        </p>
      )}
      {/* Web text: never rendered as Markdown. */}
      {value !== undefined && (
        <p className="text-sm break-words whitespace-pre-wrap select-text">{value}</p>
      )}
    </div>
  )
}

/** What each day's rounds found, one plain-text file a day. */
export function AeroRadarReports({
  days,
  version
}: {
  days: readonly string[]
  version: number
}): React.JSX.Element {
  const t = useTranslate()
  const [day, setDay] = useState<string | null>(null)
  if (day) {
    return <Report key={day} day={day} version={version} onBack={() => setDay(null)} />
  }
  if (days.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('aero.radar.noReports', 'No reports yet. Each day with a round gets one.')}
      </p>
    )
  }
  return (
    <ul>
      {days.map((name) => (
        <li key={name}>
          <AeroNoteButton onClick={() => setDay(name)}>
            <span className="tabular-nums">{name}</span>
          </AeroNoteButton>
        </li>
      ))}
    </ul>
  )
}

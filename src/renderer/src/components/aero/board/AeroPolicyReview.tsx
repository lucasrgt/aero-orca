import { useState } from 'react'
import { diffLines } from 'diff'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroDispatchStatus } from '../../../../../shared/aero/aero-autopilot-dispatch'

/** The policy differs from the one the owner resumed with: shows what changed and accepts it. */
export function AeroPolicyReview({
  change,
  saving,
  onAccept
}: {
  change: NonNullable<AeroDispatchStatus['policyChange']>
  saving: boolean
  onAccept: (digest: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [shown, setShown] = useState(false)
  return (
    <div className="space-y-2">
      <Button
        size="sm"
        variant="outline"
        aria-expanded={shown}
        onClick={() => setShown((value) => !value)}
      >
        {t('aero.dispatch.reviewPolicy', 'Review the policy change')}
      </Button>
      {shown && (
        <>
          <pre className="max-h-64 overflow-auto rounded-md border border-border bg-muted/30 p-2 text-xs scrollbar-sleek">
            {diffLines(change.before, change.after).map((part, index) => {
              const sign = part.added ? '+' : part.removed ? '-' : ' '
              return (
                <span
                  key={index}
                  className={
                    part.added
                      ? 'text-(--diff-added)'
                      : part.removed
                        ? 'text-(--diff-removed)'
                        : 'text-muted-foreground'
                  }
                >
                  {part.value.replace(/\n$/, '').replace(/^/gm, `${sign} `)}
                  {'\n'}
                </span>
              )
            })}
          </pre>
          <Button size="sm" disabled={saving} onClick={() => onAccept(change.digest)}>
            {t('aero.dispatch.acceptPolicy', 'Accept this policy')}
          </Button>
        </>
      )}
    </div>
  )
}

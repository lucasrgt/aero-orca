import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroArming } from '../../../../../shared/aero/aero-autonomy-arming'
import { announceAeroAutonomyChange } from '../board/aero-decision-inbox-store'
import { AeroUnattendedReview } from './AeroUnattendedReview'
import { setAeroUnattendedReviewOpen } from './aero-unattended-review-store'

/** The one place that resumes unattended work after an app start. */
export function AeroUnattendedReviewDialog(): React.JSX.Element {
  const t = useTranslate(),
    revision = useRef(0)
  const [arming, setArming] = useState<AeroArming | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const request = ++revision.current
    try {
      const next = await window.api.aeroAutonomy.arming()
      if (request === revision.current) {
        setArming(next)
      }
    } catch (reason) {
      if (request === revision.current) {
        setArming(null)
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    }
  }, [])
  useEffect(() => void load(), [load])

  async function resume(digest: string) {
    setBusy(true)
    setError(null)
    await window.api.aeroAutonomy
      .arm({ digest })
      .then(
        () => {
          setAeroUnattendedReviewOpen(false)
          announceAeroAutonomyChange()
        },
        (reason: unknown) => {
          // What was saved changed since it was shown: show the new state, never resume it unseen.
          setError(reason instanceof Error ? reason.message : String(reason))
          return load()
        }
      )
      .finally(() => setBusy(false))
  }

  return (
    <Dialog open onOpenChange={setAeroUnattendedReviewOpen}>
      <DialogContent size="list" surface="security" initialFocus="cancel" scrollable busy={busy}>
        <DialogHeader>
          <DialogTitle>{t('aero.unattended.title', 'Resume unattended work?')}</DialogTitle>
          <DialogDescription>
            {t(
              'aero.unattended.description',
              'Everything that runs by itself pauses each time Aero Orca starts. This is what was saved. Check it: resuming puts exactly this in force until the app closes.'
            )}
          </DialogDescription>
        </DialogHeader>
        {arming ? (
          <AeroUnattendedReview arming={arming} />
        ) : (
          !error && (
            <p role="status" className="text-xs text-muted-foreground">
              {t('aero.unattended.reading', 'Reading what was saved…')}
            </p>
          )
        )}
        {error && <DialogError>{error}</DialogError>}
        <DialogFooter>
          <DialogCancel>{t('aero.unattended.notNow', 'Not now')}</DialogCancel>
          <Button
            size="sm"
            disabled={!arming?.waiting || busy}
            onClick={() => arming && void resume(arming.digest)}
          >
            {t('aero.unattended.resume', 'Resume')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

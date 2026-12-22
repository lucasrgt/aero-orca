import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { setAeroUnattendedReviewOpen } from './aero-unattended-review-store'

/** Stands where controls that would start work are, until the owner resumes them. */
export function AeroUnattendedPaused(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-2 rounded-md border border-border p-2">
      <p role="status" className="text-xs">
        {t(
          'aero.unattended.paused',
          'Paused since Aero Orca started. Nothing runs by itself until you review and resume it.'
        )}
      </p>
      <Button size="sm" variant="outline" onClick={() => setAeroUnattendedReviewOpen(true)}>
        {t('aero.unattended.review', 'Review and resume')}
      </Button>
    </div>
  )
}

import { useEffect } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-identity'
import { AeroUnattendedReviewDialog } from './AeroUnattendedReviewDialog'
import {
  setAeroUnattendedReviewOpen,
  useAeroUnattendedReviewOpen
} from './aero-unattended-review-store'

/** Asks the owner, once per app start, whether the saved unattended work may resume. */
export function AeroUnattendedGate(): React.JSX.Element | null {
  const open = useAeroUnattendedReviewOpen()
  useEffect(() => {
    if (!isMainWindow() || isWebClientLocation()) {
      return
    }
    void window.api.aeroAutonomy
      .arming()
      .then(({ waiting }) => waiting && setAeroUnattendedReviewOpen(true))
      // A damaged file pauses everything too; the Autonomy tab shows why.
      .catch(() => undefined)
  }, [])
  return open ? <AeroUnattendedReviewDialog /> : null
}

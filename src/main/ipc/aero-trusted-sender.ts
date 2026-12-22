import type { IpcMainInvokeEvent } from 'electron'
import { isFullTrustUIRendererMainFrame } from './ui'

/** Anything that spends, publishes, writes a board or changes a permission answers the main window only. */
export function assertAeroTrustedSender(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRendererMainFrame(event)) {
    throw new Error('Unauthorized Aero request sender')
  }
}

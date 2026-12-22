import { useSyncExternalStore } from 'react'
import { PanelTop } from 'lucide-react'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  aeroSessionStripEnabled,
  aeroSessionStripKept,
  toggleAeroSessionStripKept
} from './aero-session-strip-setting'

/** Keeps an agent in the strip across projects while it is idle, or stops keeping it. */
export function AeroKeepInStripMenuItem({
  paneKey
}: {
  paneKey: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const enabled = useSyncExternalStore(
    aeroSessionStripEnabled.subscribe,
    aeroSessionStripEnabled.read
  )
  const kept = useSyncExternalStore(aeroSessionStripKept.subscribe, aeroSessionStripKept.read)
  if (!enabled || isWebClientLocation()) {
    return null
  }
  return (
    <ContextMenuItem onSelect={() => toggleAeroSessionStripKept(paneKey)}>
      <PanelTop className="size-3.5 shrink-0" />
      {kept.has(paneKey)
        ? t('aero.sessionStrip.unkeep', 'Stop Keeping in Agent Strip')
        : t('aero.sessionStrip.keep', 'Keep in Agent Strip')}
    </ContextMenuItem>
  )
}

import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { AutomaticUpdatesSetting } from '../../settings/updates/AutomaticUpdatesSetting'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { AeroUpdateSection } from './AeroUpdateSection'
import { AeroChatCleanupGroup } from '../chat-cleanup/AeroChatCleanupGroup'

/** Replaces the upstream release UI: no channels, no delay, no remote-server release feed, only the fork's local build updates. */
export function AeroGeneralUpdateSettingsSection({
  children,
  headerAction
}: { children?: React.ReactNode; headerAction?: React.ReactNode } = {}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <AeroChatCleanupGroup />
      <SettingsGroup
        key="updates"
        title={t('settings.general.aero.about.title', 'About')}
        action={headerAction ? <div className="pe-2">{headerAction}</div> : undefined}
      >
        {/* A web client has no desktop main process to build or restart. */}
        {isWebClientLocation() ? null : <AeroUpdateSection />}
        {isWebClientLocation() ? null : (
          <AutomaticUpdatesSetting
            descriptionOverride={t(
              'aero.updates.automaticDescription',
              'Builds new commits from the fork in the background and asks you to restart to apply them. It never restarts by itself.'
            )}
          />
        )}
        {children}
      </SettingsGroup>
    </>
  )
}

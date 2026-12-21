import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { NumberField } from '../../settings/form-controls/SettingsFormControls'
import {
  AERO_QUOTA_ALERT_DEFAULT_SESSION,
  AERO_QUOTA_ALERT_DEFAULT_WEEKLY,
  AERO_QUOTA_ALERT_MIN,
  AERO_QUOTA_ALERT_OFF
} from '../../../../../shared/aero/aero-quota-alerts'
import { useAeroQuotaAlertSettings, writeAeroQuotaAlertSettings } from './aero-quota-alerts-store'
import { AERO_QUOTA_ALERTS_ANCHOR } from './aero-quota-alerts-search'

/** Settings > General: the usage at which an agent plan's window warns before it runs out. */
export function AeroQuotaAlertsGroup(): React.JSX.Element {
  const t = useTranslate()
  const settings = useAeroQuotaAlertSettings()
  const range = { min: AERO_QUOTA_ALERT_MIN, max: AERO_QUOTA_ALERT_OFF, integer: true, suffix: '%' }
  return (
    <SettingsGroup
      id={AERO_QUOTA_ALERTS_ANCHOR}
      title={t('aero.quotaAlerts.title', 'Quota alerts')}
    >
      <NumberField
        {...range}
        label={t('aero.quotaAlerts.session', 'Session (5h) warning at')}
        description={t(
          'aero.quotaAlerts.sessionDescription',
          'Warns once per window when a plan’s 5-hour session reaches this usage, in the app and as a system notification when the main window is not in focus. 100 turns it off.'
        )}
        value={settings.session}
        defaultValue={AERO_QUOTA_ALERT_DEFAULT_SESSION}
        onChange={(session) => writeAeroQuotaAlertSettings({ session })}
      />
      <NumberField
        {...range}
        label={t('aero.quotaAlerts.weekly', 'Weekly and monthly warning at')}
        description={t(
          'aero.quotaAlerts.weeklyDescription',
          'The same warning for the weekly, monthly and Fable windows, which take days to come back. 100 turns it off.'
        )}
        value={settings.weekly}
        defaultValue={AERO_QUOTA_ALERT_DEFAULT_WEEKLY}
        onChange={(weekly) => writeAeroQuotaAlertSettings({ weekly })}
      />
    </SettingsGroup>
  )
}

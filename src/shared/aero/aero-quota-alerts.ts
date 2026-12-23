// Fork: AeroFortress quota alerts, a warning once a plan window crosses the user's threshold.

export const AERO_QUOTA_ALERT_MIN = 50
/** 100 turns the alert off: a window at 100% has already stopped the agent. */
export const AERO_QUOTA_ALERT_OFF = 100
export const AERO_QUOTA_ALERT_DEFAULT_SESSION = 90
export const AERO_QUOTA_ALERT_DEFAULT_WEEKLY = 98

export type AeroQuotaAlertSettings = {
  /** For the 5-hour session window. */
  session: number
  /** For the weekly, monthly and Fable windows, which take days to come back. */
  weekly: number
}

export const defaultAeroQuotaAlertSettings = (): AeroQuotaAlertSettings => ({
  session: AERO_QUOTA_ALERT_DEFAULT_SESSION,
  weekly: AERO_QUOTA_ALERT_DEFAULT_WEEKLY
})

function threshold(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }
  return Math.min(AERO_QUOTA_ALERT_OFF, Math.max(AERO_QUOTA_ALERT_MIN, Math.round(value)))
}

export function normalizeAeroQuotaAlertSettings(value: unknown): AeroQuotaAlertSettings {
  const fallback = defaultAeroQuotaAlertSettings()
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    session: threshold(record.session, fallback.session),
    weekly: threshold(record.weekly, fallback.weekly)
  }
}

export function parseAeroQuotaAlertSettings(raw: string | null): AeroQuotaAlertSettings {
  if (!raw) {
    return defaultAeroQuotaAlertSettings()
  }
  try {
    return normalizeAeroQuotaAlertSettings(JSON.parse(raw))
  } catch {
    return defaultAeroQuotaAlertSettings()
  }
}

/** Keys of the windows already warned about; a key leaves once its window drops back below. */
export function parseAeroQuotaAlertFired(raw: string | null): string[] {
  try {
    const value: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(value) ? value.filter((key) => typeof key === 'string') : []
  } catch {
    return []
  }
}

export type AeroQuotaAlertNotice = { title: string; body: string }

export type AeroQuotaAlertsApi = {
  /** Shows a system notification; false when the OS has none. */
  notify: (notice: AeroQuotaAlertNotice) => Promise<boolean>
  /** Tells main the thresholds, which are saved in the window, for the alerts on Telegram. */
  setThresholds: (settings: AeroQuotaAlertSettings) => Promise<void>
}

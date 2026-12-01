import type { AeroAutonomyReading } from './aero-autonomy-control'

export const AERO_WEEK_MS = 7 * 24 * 60 * 60_000

export type AeroCreditWindow = {
  kind: 'unknown' | 'waiting-for-week' | 'ask' | 'paced' | 'free' | 'approved'
  ceiling: number | null
  until: number
}

/** Calendar boundaries use local time; quota identity and activity use epoch time across DST. */
export function aeroCreditWindow(input: {
  now: number
  reading: AeroAutonomyReading
  weeklyPct: number | null
  freePct: number
  ownerActivityAt: number | null
  approvedUntil: number | null
}): AeroCreditWindow {
  const { now, reading, weeklyPct, freePct, ownerActivityAt, approvedUntil } = input
  const closed = (kind: AeroCreditWindow['kind']): AeroCreditWindow => ({
    kind,
    ceiling: null,
    until: now
  })
  if (
    !Number.isFinite(now) ||
    !reading.known ||
    !Number.isFinite(reading.resetsAt) ||
    reading.resetsAt <= now ||
    reading.resetsAt > now + AERO_WEEK_MS ||
    weeklyPct === null ||
    !Number.isFinite(weeklyPct) ||
    weeklyPct < 0 ||
    weeklyPct > 100 ||
    !Number.isFinite(freePct) ||
    freePct < 0 ||
    freePct > 100
  ) {
    return closed('unknown')
  }
  if (
    ownerActivityAt === null ||
    !Number.isFinite(ownerActivityAt) ||
    ownerActivityAt < reading.weekStartsAt ||
    ownerActivityAt > now
  ) {
    return closed('waiting-for-week')
  }
  const date = new Date(now),
    day = date.getDay(),
    hour = date.getHours()
  const boundary = (days: number, hours: number) => {
    const end = new Date(now)
    end.setDate(end.getDate() + days)
    end.setHours(hours, 0, 0, 0)
    return Math.min(end.getTime(), reading.resetsAt)
  }
  if ((day === 5 && hour >= 17) || day === 6 || (day === 0 && hour < 4)) {
    return { kind: 'free', ceiling: freePct, until: boundary(day === 5 ? 2 : day === 6 ? 1 : 0, 4) }
  }
  if (approvedUntil !== null && Number.isFinite(approvedUntil) && approvedUntil > now) {
    return {
      kind: 'approved',
      ceiling: weeklyPct,
      until: Math.min(approvedUntil, reading.resetsAt)
    }
  }
  const weekday = hour < 8 ? (day + 6) % 7 : day
  if ((hour >= 22 || hour < 8) && weekday >= 1 && weekday <= 5) {
    return {
      kind: 'paced',
      ceiling: Math.min(weeklyPct, weekday * 20),
      until: boundary(hour >= 22 ? 1 : 0, 8)
    }
  }
  return closed('ask')
}

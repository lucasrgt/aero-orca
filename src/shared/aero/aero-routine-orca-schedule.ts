import { getAutomationScheduleInputError } from '../automations/scheduling/automation-schedule-parsing'
import type { AeroRoutineSchedule, AeroWeekday } from './aero-routine-schedule'

export type AeroOrcaSchedule =
  | { ok: true; schedule: string; note?: string }
  | { ok: false; reason: string }

const RRULE_DAYS: Record<AeroWeekday, string> = {
  mon: 'MO',
  tue: 'TU',
  wed: 'WE',
  thu: 'TH',
  fri: 'FR',
  sat: 'SA',
  sun: 'SU'
}
const MINUTES_PER_HOUR = 60
const HOURS_PER_DAY = 24
const ANCHORED_NOTE =
  'Aero counts the interval from the last run; Orca fires on the clock, from midnight'

function clock(time: string): { hour: number; minute: number } {
  const [hour, minute] = time.split(':').map(Number)
  return { hour, minute }
}

/** Every Nm/h/d as the calendar schedule Orca stores, or why it has no exact equivalent. */
function everySchedule(minutes: number): AeroOrcaSchedule {
  if (minutes < MINUTES_PER_HOUR) {
    return MINUTES_PER_HOUR % minutes === 0
      ? { ok: true, schedule: `*/${minutes} * * * *`, note: ANCHORED_NOTE }
      : { ok: false, reason: `every ${minutes}m does not divide an hour evenly` }
  }
  if (minutes % MINUTES_PER_HOUR !== 0) {
    return { ok: false, reason: `every ${minutes}m is not a whole number of hours` }
  }
  const hours = minutes / MINUTES_PER_HOUR
  if (hours === 1) {
    return { ok: true, schedule: 'FREQ=HOURLY;BYMINUTE=0', note: ANCHORED_NOTE }
  }
  if (hours < HOURS_PER_DAY) {
    return HOURS_PER_DAY % hours === 0
      ? { ok: true, schedule: `0 */${hours} * * *`, note: ANCHORED_NOTE }
      : { ok: false, reason: `every ${hours}h does not divide a day evenly` }
  }
  return hours === HOURS_PER_DAY
    ? { ok: true, schedule: 'FREQ=DAILY;BYHOUR=0;BYMINUTE=0', note: ANCHORED_NOTE }
    : { ok: false, reason: `every ${hours / HOURS_PER_DAY}d has no fixed calendar equivalent` }
}

function unchecked(schedule: AeroRoutineSchedule): AeroOrcaSchedule {
  if (schedule.kind === 'every') {
    return everySchedule(schedule.minutes)
  }
  const { hour, minute } = clock(schedule.time)
  return {
    ok: true,
    schedule:
      schedule.kind === 'daily'
        ? `FREQ=DAILY;BYHOUR=${hour};BYMINUTE=${minute}`
        : `FREQ=WEEKLY;BYDAY=${RRULE_DAYS[schedule.weekday]};BYHOUR=${hour};BYMINUTE=${minute}`
  }
}

/** An Aero routine schedule as the cron or RRULE text an Orca automation keeps; Orca's own input check has the last word. */
export function mapAeroScheduleToOrca(schedule: AeroRoutineSchedule): AeroOrcaSchedule {
  const mapped = unchecked(schedule)
  if (!mapped.ok) {
    return mapped
  }
  return getAutomationScheduleInputError(mapped.schedule) === null
    ? mapped
    : { ok: false, reason: `Orca refuses the schedule "${mapped.schedule}"` }
}

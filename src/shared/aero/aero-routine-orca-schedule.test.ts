import { describe, expect, it } from 'vitest'
import { parseAeroRoutineSchedule } from './aero-routine-schedule'
import { mapAeroScheduleToOrca } from './aero-routine-orca-schedule'

const orca = (aero: string) => {
  const parsed = parseAeroRoutineSchedule(aero)
  if (!parsed.ok) {
    throw new Error(`fixture ${aero} must parse`)
  }
  return mapAeroScheduleToOrca(parsed.value)
}

describe('mapAeroScheduleToOrca', () => {
  it.each([
    ['daily 03:00', 'FREQ=DAILY;BYHOUR=3;BYMINUTE=0'],
    ['daily 8:05', 'FREQ=DAILY;BYHOUR=8;BYMINUTE=5'],
    ['weekly mon 07:30', 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=7;BYMINUTE=30'],
    ['weekly seg 09:00', 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0'],
    ['weekly sáb 23:59', 'FREQ=WEEKLY;BYDAY=SA;BYHOUR=23;BYMINUTE=59'],
    ['weekly domingo 04:00', 'FREQ=WEEKLY;BYDAY=SU;BYHOUR=4;BYMINUTE=0'],
    ['every 30m', '*/30 * * * *'],
    ['every 1h', 'FREQ=HOURLY;BYMINUTE=0'],
    ['every 3h', '0 */3 * * *'],
    ['every 1d', 'FREQ=DAILY;BYHOUR=0;BYMINUTE=0']
  ])('maps %s', (aero, schedule) => {
    expect(orca(aero)).toMatchObject({ ok: true, schedule })
  })

  it('says when an interval is anchored to the clock instead of the last run', () => {
    expect(orca('every 3h')).toMatchObject({ note: expect.stringContaining('last run') })
    expect(orca('daily 03:00')).not.toHaveProperty('note')
  })

  it.each([
    ['every 7m', 'divide an hour'],
    ['every 90m', 'whole number of hours'],
    ['every 5h', 'divide a day'],
    ['every 2d', 'no fixed calendar equivalent']
  ])('refuses %s, which has no exact calendar form', (aero, reason) => {
    expect(orca(aero)).toMatchObject({ ok: false, reason: expect.stringContaining(reason) })
  })

  it('leaves every accepted schedule to Orca own input check', () => {
    expect(orca('every 1m')).toMatchObject({ ok: true })
    expect(orca('every 0m')).toMatchObject({ ok: false })
  })
})

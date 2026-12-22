import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { aeroUserDataPath } from '../data-store/aero-data-store-file'
import { saveAeroPhoneChoice } from './aero-phone-choice'
import { expectAeroPhoneGate, passAeroPhoneGate, setAeroPhoneGate } from './aero-phone-gate'

const cred = { telegramBotId: '1', ownerUserId: '7' }
const update = { update_id: 1 }

afterEach(async () => {
  setAeroPhoneGate(null)
  await rm(join(aeroUserDataPath(), 'aero-phone.json'), { force: true })
})

test('until the window is ready the chosen bot waits and every other bot answers as usual', async () => {
  // Headless: nobody expects a gate.
  expect(await passAeroPhoneGate(cred, update)).toBe(false)

  expectAeroPhoneGate()
  expect(await passAeroPhoneGate(cred, update)).toBe(false)

  await saveAeroPhoneChoice(cred)
  expect(await passAeroPhoneGate({ ...cred, telegramBotId: '2' }, update)).toBe(false)
  await expect(passAeroPhoneGate(cred, update, 1)).rejects.toThrow('still starting')
  const held = passAeroPhoneGate(cred, update)
  setAeroPhoneGate(async () => true)
  expect(await held).toBe(true)
})

test('a choice that cannot be read lets nothing through', async () => {
  expectAeroPhoneGate()
  await writeFile(join(aeroUserDataPath(), 'aero-phone.json'), 'not json')
  await expect(passAeroPhoneGate(cred, update)).rejects.toThrow('could not read its setting')
})

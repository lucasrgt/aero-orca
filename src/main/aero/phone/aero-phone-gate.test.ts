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

test('with the choice unreadable only what is for Aero is held back', async () => {
  expectAeroPhoneGate()
  await writeFile(join(aeroUserDataPath(), 'aero-phone.json'), 'not json')
  const from = { id: 7, is_bot: false, first_name: 'Ada' }
  const says = (text: string) =>
    passAeroPhoneGate(cred, {
      update_id: 2,
      message: { message_id: 1, date: 1, chat: { id: 7, type: 'private' }, from, text }
    })
  expect(await says('summarize today')).toBe(false)
  for (const command of ['/stop', '/ask why?', '/routines', '/agents', '/ws']) {
    await expect(says(command)).rejects.toThrow('could not read its setting')
  }
  const press = { update_id: 3, callback_query: { id: 'c', from, data: 'aero:x' } }
  await expect(passAeroPhoneGate(cred, press)).rejects.toThrow('could not read its setting')
})

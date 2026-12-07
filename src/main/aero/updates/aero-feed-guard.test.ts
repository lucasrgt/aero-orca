import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
import {
  AERO_APP_ID,
  AERO_BUILD_LOCK_STALE_MS,
  AERO_INSTALL_MARKER_NAME,
  AERO_EXECUTABLE_NAME,
  AERO_FORK_BRANCH,
  AERO_FORK_REMOTE_URL,
  AERO_INSTALL_DIR_NAME,
  AERO_PRODUCT_NAME,
  AERO_UPDATE_WORK_DIR_NAME
} from '../../../shared/aero/updates/aero-update-identity'
import { AERO_UPSTREAM_FEED_DISABLED, guardAeroAutoUpdater } from './aero-feed-guard'
import * as scriptOptions from '../../../../config/scripts/aero/aero-update-options.mjs'
import * as stagingScript from '../../../../config/scripts/aero/aero-update-staging.mjs'

const requireCjs = createRequire(import.meta.url)

it('switches the stock updater off so no feed can be set or fetched', async () => {
  const fake = {
    setFeedURL: (_options: unknown) => undefined,
    checkForUpdates: () => Promise.resolve('fetched'),
    downloadUpdate: () => Promise.resolve('fetched'),
    quitAndInstall: () => undefined
  }
  const guarded = guardAeroAutoUpdater(fake)
  expect(() =>
    guarded.setFeedURL({ provider: 'generic', url: 'https://github.com/stablyai/orca' })
  ).toThrow(AERO_UPSTREAM_FEED_DISABLED)
  await expect(guarded.checkForUpdates()).rejects.toThrow(AERO_UPSTREAM_FEED_DISABLED)
  await expect(guarded.downloadUpdate()).rejects.toThrow(AERO_UPSTREAM_FEED_DISABLED)
  expect(() => guarded.quitAndInstall()).toThrow(AERO_UPSTREAM_FEED_DISABLED)
})

it('keeps the packaged identity, the build overlay and the build script in agreement', () => {
  const overlay = requireCjs('../../../../config/electron-builder.aero.cjs')
  expect(overlay.appId).toBe(AERO_APP_ID)
  expect(overlay.productName).toBe(AERO_PRODUCT_NAME)
  expect(`${overlay.win.executableName}.exe`).toBe(AERO_EXECUTABLE_NAME)
  // No publish target means no app-update.yml, so a packaged build has no feed at all.
  expect(overlay.publish).toBeNull()
  expect(scriptOptions.AERO_REMOTE_URL).toBe(AERO_FORK_REMOTE_URL)
  expect(scriptOptions.AERO_BRANCH).toBe(AERO_FORK_BRANCH)
  expect(scriptOptions.AERO_EXECUTABLE_NAME).toBe(AERO_EXECUTABLE_NAME)
  // The bundled CLI launcher finds the app by this exact name.
  expect(AERO_EXECUTABLE_NAME).toBe('Orca.exe')
  expect(scriptOptions.AERO_INSTALL_MARKER_NAME).toBe(AERO_INSTALL_MARKER_NAME)
  expect(stagingScript.STALE_LOCK_MS).toBe(AERO_BUILD_LOCK_STALE_MS)
  expect(scriptOptions.AERO_INSTALL_DIR_NAME).toBe(AERO_INSTALL_DIR_NAME)
  expect(scriptOptions.AERO_UPDATE_WORK_DIR_NAME).toBe(AERO_UPDATE_WORK_DIR_NAME)
  expect(AERO_FORK_REMOTE_URL).not.toMatch(/stablyai/i)
})

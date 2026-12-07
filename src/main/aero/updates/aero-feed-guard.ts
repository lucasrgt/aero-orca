export const AERO_UPSTREAM_FEED_DISABLED =
  'The upstream update feed is disabled in Aero Orca builds; updates come from the fork'

type GuardableUpdater = {
  setFeedURL: (options: never) => void
  checkForUpdates: () => Promise<unknown>
  downloadUpdate: (...args: never[]) => Promise<unknown>
  quitAndInstall: (...args: never[]) => void
}

/**
 * electron-updater is reachable only through the loader, and the fork answers every update entry point
 * itself, so the stock updater is switched off: it can neither be pointed at a feed nor fetch anything.
 */
export function guardAeroAutoUpdater<T extends GuardableUpdater>(updater: T): T {
  const refuse = (): never => {
    throw new Error(AERO_UPSTREAM_FEED_DISABLED)
  }
  updater.setFeedURL = refuse
  updater.checkForUpdates = () => Promise.reject(new Error(AERO_UPSTREAM_FEED_DISABLED))
  updater.downloadUpdate = () => Promise.reject(new Error(AERO_UPSTREAM_FEED_DISABLED))
  updater.quitAndInstall = refuse
  return updater
}

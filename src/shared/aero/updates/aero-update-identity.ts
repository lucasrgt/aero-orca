/** Identity of a packaged fork build; config/electron-builder.aero.cjs and config/scripts/aero repeat these and a test pins them together. */
export const AERO_APP_ID = 'com.lucasrgt.aero-orca'
export const AERO_PRODUCT_NAME = 'Aero Orca'
/** Must stay Orca.exe: the bundled CLI launcher finds the app by that name. */
export const AERO_EXECUTABLE_NAME = 'Orca.exe'
export const AERO_START_MENU_SHORTCUT_NAME = 'Aero Orca.lnk'
/** Written into an install folder by `pnpm aero:install`; apply only swaps folders that carry it or are the default one. */
export const AERO_INSTALL_MARKER_NAME = '.aero-install'
export const AERO_USER_DATA_DIR_NAME = 'aero-orca'
export const AERO_INSTALL_DIR_NAME = 'aero-orca'
export const AERO_UPDATE_WORK_DIR_NAME = 'aero-orca-update'
/** The only update source: the fork's own remote, never an upstream repository. */
export const AERO_FORK_REMOTE_URL = 'https://github.com/lucasrgt/aero-orca.git'
export const AERO_FORK_BRANCH = 'main'
/** A build.lock older than this is stale; the builder (config/scripts/aero/aero-update-staging.mjs) applies the same limit. */
export const AERO_BUILD_LOCK_STALE_MS = 3 * 60 * 60 * 1000
export const AERO_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
export const AERO_UPDATE_STARTUP_DELAY_MS = 2 * 60 * 1000

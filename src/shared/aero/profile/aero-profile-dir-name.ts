import { AERO_USER_DATA_DIR_NAME } from '../updates/aero-update-identity'

const UPSTREAM_PROFILE_DIR_NAME = 'orca'
// Process-wide on purpose: the app's bundles and the bundled CLI each carry their own copy of this module,
// so a module variable set by one copy would be invisible to the others.
const AERO_PROFILE_FLAG = Symbol.for('aero.profile')

/** Called by the packaged Aero app at startup and by the bundled CLI once it finds it runs from an Aero install. */
export function declareAeroProfileDirName(): void {
  Reflect.set(globalThis, AERO_PROFILE_FLAG, true)
}

/** Test hook: forgets the declaration. */
export function resetAeroProfileDirName(): void {
  Reflect.deleteProperty(globalThis, AERO_PROFILE_FLAG)
}

/**
 * The profile folder name under the platform's app-data directory: `aero-orca` once an Aero install declared
 * itself in this process, upstream's `orca` otherwise. No filesystem access, so main-process code can call it
 * freely; the declaration comes from a check for resources/aero-update next to the executable (aero-cli-profile.ts)
 * that the CLI runs first thing, and from the app's own startup.
 */
export function getPlatformProfileDirName(): string {
  return Object.getOwnPropertyDescriptor(globalThis, AERO_PROFILE_FLAG)?.value === true
    ? AERO_USER_DATA_DIR_NAME
    : UPSTREAM_PROFILE_DIR_NAME
}

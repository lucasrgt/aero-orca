export const AERO_HANDLER_KEYS = [
  'aero inspect',
  'aero import stage',
  'aero import apply',
  'aero autopilot verify',
  'aero nya recall',
  'aero nya remember',
  'aero nya check',
  'aero store set',
  'aero store clear',
  'aero store list'
]

export async function loadAeroHandlers() {
  return {
    ...(await import('./aero-inspect.js')).AERO_HANDLERS,
    ...(await import('./aero-import.js')).AERO_IMPORT_HANDLERS,
    ...(await import('./aero-autopilot.js')).AERO_AUTOPILOT_HANDLERS,
    ...(await import('./aero-nya.js')).AERO_NYA_HANDLERS,
    ...(await import('./aero-store.js')).AERO_STORE_HANDLERS
  }
}

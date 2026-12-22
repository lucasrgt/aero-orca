import { hasOfficialPluginPublisher } from '../plugins/catalog/plugin-marketplace'

/** Exact keys, so no other plugin of this publisher is trusted as part of the app. */
const AERO_BUNDLED_PLUGIN_KEYS: ReadonlySet<string> = new Set(['lucasrgt.frutiger-aero'])

/** An Aero plugin comes only with the app, so nothing else may install under its name. */
export function isAeroBundledPluginKey(pluginKey: string): boolean {
  return AERO_BUNDLED_PLUGIN_KEYS.has(pluginKey)
}

/** Whether a release may ship this plugin: Orca's own, or one this fork's index carries. */
export function mayShipAsBundledPlugin(pluginKey: string): boolean {
  return hasOfficialPluginPublisher(pluginKey) || isAeroBundledPluginKey(pluginKey)
}

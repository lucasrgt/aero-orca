import type { GlobalSettings } from '../settings/global-settings-types'
import { normalizeSourceControlAiSettings } from '../source-control/ai/settings/source-control-ai-settings'

/** AeroFortress names every new chat on a cheap model; Orca only does once a naming model is picked. */
const AERO_NAMING_MODELS = { claude: 'haiku', codex: 'gpt-5.4-mini' }

type NamingSettings = Pick<GlobalSettings, 'sourceControlAi'> & {
  commitMessageAi?: GlobalSettings['commitMessageAi']
}

/** `settings` with the cheap naming models when the user chose no naming agent, model or effort. */
export function withAeroChatNamingDefaults<T extends NamingSettings>(settings: T): T {
  const ai = normalizeSourceControlAiSettings(settings.sourceControlAi, settings.commitMessageAi)
  const recipe = ai.actions?.conversationName
  const choice = ai.modelOverridesByOperation?.conversationName
  const chosen =
    !!recipe?.agentId ||
    !!recipe?.agentArgs?.trim() ||
    Object.keys(choice?.selectedModelByAgent ?? {}).length > 0 ||
    Object.keys(choice?.selectedModelByAgentByHost ?? {}).length > 0 ||
    Object.keys(choice?.selectedThinkingByModel ?? {}).length > 0
  if (chosen) {
    return settings
  }
  return {
    ...settings,
    sourceControlAi: {
      ...ai,
      modelOverridesByOperation: {
        ...ai.modelOverridesByOperation,
        conversationName: { ...choice, selectedModelByAgent: { ...AERO_NAMING_MODELS } }
      }
    }
  }
}

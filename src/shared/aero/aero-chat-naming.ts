import type { GlobalSettings } from '../settings/global-settings-types'
import { normalizeSourceControlAiSettings } from '../source-control/ai/settings/source-control-ai-settings'
import { DEFAULT_SOURCE_CONTROL_ACTION_COMMAND_TEMPLATES } from '../source-control/ai/recipes/source-control-ai-actions'

/** AeroFortress names every new chat on a cheap model; Orca only does once a naming model is picked. */
const AERO_NAMING_MODELS: Readonly<Record<string, string>> = {
  claude: 'haiku',
  codex: 'gpt-5.4-mini'
}

type NamingSettings = Pick<GlobalSettings, 'sourceControlAi'> & {
  commitMessageAi?: GlobalSettings['commitMessageAi']
}

/** `settings` with `provider`'s cheap naming model when the user set up no naming of their own;
 *  other agents keep upstream's opt-in. */
export function withAeroChatNamingDefaults<T extends NamingSettings>(
  settings: T,
  provider: string
): T {
  const model = AERO_NAMING_MODELS[provider]
  if (!model) {
    return settings
  }
  const ai = normalizeSourceControlAiSettings(settings.sourceControlAi, settings.commitMessageAi)
  const recipe = ai.actions?.conversationName
  const choice = ai.modelOverridesByOperation?.conversationName
  const chosen =
    !!recipe?.agentId ||
    !!recipe?.agentArgs?.trim() ||
    // A custom template already opts in, on the model the user picked elsewhere.
    (recipe?.commandInputTemplate !== undefined &&
      recipe.commandInputTemplate.trim() !==
        DEFAULT_SOURCE_CONTROL_ACTION_COMMAND_TEMPLATES.conversationName) ||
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
        conversationName: { ...choice, selectedModelByAgent: { [provider]: model } }
      }
    }
  }
}

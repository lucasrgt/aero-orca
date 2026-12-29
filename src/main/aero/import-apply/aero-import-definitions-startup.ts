import { app } from 'electron'
import { BotCreate } from '../../../shared/rpc-contract/bots-params'
import type { Store } from '../../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { adoptStagedAeroDefinitions } from './aero-import-definitions-adoption'

let started = false

/** Once per run, on the first window: a profile built by `import apply` gets its routines and specialists. */
export function startAeroDefinitionsAdoption(store: Store, runtime: OrcaRuntimeService): void {
  if (started) {
    return
  }
  started = true
  void adoptStagedAeroDefinitions(app.getPath('userData'), {
    repos: () => store.getRepos(),
    automations: () => store.listAutomations(),
    createAutomation: async (input, repo) => {
      const automation = store.createAutomation(input, { resolvedRepo: repo })
      // The receipt says `created` only for what is on disk.
      await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
      return automation
    },
    bots: () => runtime.parts.bots.records.list(),
    assertBotsEnabled: () => runtime.parts.bots.records.assertEnabled(),
    // The same gate `orca bot create` passes through before the controller sees the params.
    createBot: (params) => runtime.parts.bots.records.create(BotCreate.parse(params)),
    endBotFirstRun: (botId) => runtime.parts.bots.records.endFirstRun(botId)
  }).catch((error: unknown) => {
    console.warn('[aero-import] could not adopt the staged routines and specialists', error)
  })
}

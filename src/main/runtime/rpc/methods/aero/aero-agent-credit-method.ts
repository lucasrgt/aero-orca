import { AeroAgentCreditParams } from '#shared/rpc-contract/aero/aero-agent-credit-params'
import { defineMethod, notShared } from '../../core'

/** Lets `orca aero mcp` ask whether the owner's controls pay for a triage. Nothing here arms. */
export const AERO_AGENT_CREDIT_METHODS = [
  defineMethod({
    name: 'aero.agentCredit',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: AeroAgentCreditParams,
    handler: async ({ repo, charge }, { clientKind }) => {
      if (clientKind !== undefined) {
        throw new Error('Aero autonomy is only available to the local Orca CLI.')
      }
      const { readAeroAgentCredit } = await import('../../../../aero/autonomy/aero-agent-credit')
      return readAeroAgentCredit(repo, charge)
    }
  })
]

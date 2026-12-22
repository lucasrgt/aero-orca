import {
  ClaudeControlRequestError,
  createClaudeControlSurface,
  runClaudeControl,
  type ClaudeControlOptions,
  type ClaudeControlQuery,
  type ClaudeControlSurface
} from './claude-agent-sdk-control-requests'

/** What Orca asks of a session it launched; a kept agent has only the shared surface. */
export type ClaudeSessionControls = ClaudeControlSurface & {
  /** Connects this session to Remote Control (claude.ai/code and the Claude mobile app); a kept
   *  agent, already connected at its launch, and test connections leave it out. */
  enableRemoteControl?: (options?: ClaudeControlOptions) => Promise<unknown>
}

export function createClaudeSessionControls(query: ClaudeControlQuery): ClaudeSessionControls {
  return {
    ...createClaudeControlSurface(query),
    enableRemoteControl: (options) => {
      // Sends `remote_control` but is absent from Query's declaration.
      const enable = 'enableRemoteControl' in query ? query.enableRemoteControl : null
      return typeof enable === 'function'
        ? runClaudeControl(
            'remote_control',
            () => Promise.resolve<unknown>(enable.call(query, true)),
            options?.timeoutMs
          )
        : Promise.reject(
            new ClaudeControlRequestError(
              'remote_control',
              'this SDK exposes no remote_control request'
            )
          )
    }
  }
}

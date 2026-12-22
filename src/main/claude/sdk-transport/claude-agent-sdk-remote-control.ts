import {
  ClaudeControlRequestError,
  runClaudeControl,
  type ClaudeControlOptions,
  type ClaudeControlQuery
} from './claude-agent-sdk-control-requests'

export type ClaudeRemoteControl = {
  /** Connects this session to Remote Control (claude.ai/code and the Claude mobile app); a kept
   *  agent, already connected at its launch, and test connections leave it out. */
  enableRemoteControl?: (options?: ClaudeControlOptions) => Promise<unknown>
}

export function createClaudeRemoteControl(query: ClaudeControlQuery): ClaudeRemoteControl {
  return {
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

import { join } from 'node:path'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../shared/agent-session/agent-session-attachments'
import { nativeChatScratchRootFor } from '../native-chat/conversation-files/native-chat-scratch-folder'

/** The app's own folders where a chat leaves files for its agent, or an agent for the user. */
export function aeroAgentFileFolders(userDataPath: string): string[] {
  return [
    nativeChatScratchRootFor(userDataPath),
    join(userDataPath, AGENT_SESSION_ATTACHMENTS_DIR_NAME)
  ]
}

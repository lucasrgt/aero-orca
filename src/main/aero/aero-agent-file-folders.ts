import { basename, dirname, join } from 'node:path'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../shared/agent-session/agent-session-attachments'
import { NATIVE_CHAT_SCRATCH_DIR_ENV } from '../native-chat/conversation-files/native-chat-scratch-env'
import {
  isNativeChatScratchFolderName,
  nativeChatScratchRootFor
} from '../native-chat/conversation-files/native-chat-scratch-folder'
import { aeroPathKey } from './data-store/aero-data-store-file'

/**
 * The app's own folders where a chat leaves files for its agent, or an agent for the user. Scratch files
 * are only the calling chat's when `env` names it; a server shared between chats has no such name, and
 * nothing on disk says which chat an attachment belongs to, so those folders are every chat's.
 */
export function aeroAgentFileFolders(
  userDataPath: string,
  env: NodeJS.ProcessEnv = process.env
): string[] {
  const attachments = join(userDataPath, AGENT_SESSION_ATTACHMENTS_DIR_NAME)
  const root = nativeChatScratchRootFor(userDataPath)
  const own = env[NATIVE_CHAT_SCRATCH_DIR_ENV]
  if (!own) {
    return [root, attachments]
  }
  const isOwn =
    aeroPathKey(dirname(own)) === aeroPathKey(root) && isNativeChatScratchFolderName(basename(own))
  return isOwn ? [own, attachments] : [attachments]
}

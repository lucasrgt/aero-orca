import { Fragment, useState } from 'react'
import type React from 'react'
import { AeroNewChatGroup } from './new-chat/AeroNewChatGroup'
import { shouldShowAeroNewChat } from './new-chat/aero-new-chat-search'
import { AeroChatCleanupGroup } from './chat-cleanup/AeroChatCleanupGroup'
import { shouldShowAeroChatCleanup } from './chat-cleanup/aero-chat-cleanup-search'
import { AeroQuotaAlertsGroup } from './quota-alerts/AeroQuotaAlertsGroup'
import { shouldShowAeroQuotaAlerts } from './quota-alerts/aero-quota-alerts-search'
import { AeroAgentModesGroup } from './agent-modes/AeroAgentModesGroup'
import { shouldShowAeroAgentModes } from './agent-modes/aero-agent-modes-search'
import { AeroSessionStripGroup } from './session-strip/AeroSessionStripGroup'
import { shouldShowAeroSessionStrip } from './session-strip/aero-session-strip-search'
import { AeroQuickCaptureGroup } from './quick-capture/AeroQuickCaptureGroup'
import { shouldShowAeroQuickCapture } from './quick-capture/aero-quick-capture-search'
import { AeroWindowOpenerGroup } from './window-opener/AeroWindowOpenerGroup'
import { shouldShowAeroWindowOpener } from './window-opener/aero-window-opener-search'
import { AeroLoopsGroup } from './loops/AeroLoopsGroup'
import { shouldShowAeroLoops } from './loops/aero-loops-search'
import { AeroClaudeDesktopGroup } from './claude-desktop/AeroClaudeDesktopGroup'
import { shouldShowAeroClaudeDesktop } from './claude-desktop/aero-claude-desktop-search'
import { AeroCrashReportsGroup } from './crash-report/AeroCrashReportsGroup'
import { shouldShowAeroCrashReports } from './crash-report/aero-crash-reports-search'
import { AeroStateGroup } from './state-transfer/AeroStateGroup'
import { shouldShowAeroState } from './state-transfer/aero-state-search'
import { AeroInboxGroup } from './inbox/AeroInboxGroup'
import { shouldShowAeroInbox } from './inbox/aero-inbox-search'
import { AeroPhoneGroup } from './phone/AeroPhoneGroup'
import { shouldShowAeroPhone } from './phone/aero-phone-search'

/** The fork's Settings > General groups, each shown while it matches the search. */
export function AeroGeneralGroups({ query }: { query: string }): React.JSX.Element {
  const [imports, setImports] = useState(0)
  return (
    <>
      {/* The groups read their settings once, so an import mounts them again. */}
      <Fragment key={imports}>
        {shouldShowAeroNewChat(query) ? <AeroNewChatGroup /> : null}
        {shouldShowAeroChatCleanup(query) ? <AeroChatCleanupGroup /> : null}
        {shouldShowAeroQuotaAlerts(query) ? <AeroQuotaAlertsGroup /> : null}
        {shouldShowAeroInbox(query) ? <AeroInboxGroup /> : null}
        {shouldShowAeroPhone(query) ? <AeroPhoneGroup /> : null}
        {shouldShowAeroAgentModes(query) ? <AeroAgentModesGroup /> : null}
        {shouldShowAeroSessionStrip(query) ? <AeroSessionStripGroup /> : null}
        {shouldShowAeroQuickCapture(query) ? <AeroQuickCaptureGroup /> : null}
        {shouldShowAeroWindowOpener(query) ? <AeroWindowOpenerGroup /> : null}
        {shouldShowAeroLoops(query) ? <AeroLoopsGroup /> : null}
        {shouldShowAeroClaudeDesktop(query) ? <AeroClaudeDesktopGroup /> : null}
        {shouldShowAeroCrashReports(query) ? <AeroCrashReportsGroup /> : null}
      </Fragment>
      {shouldShowAeroState(query) ? (
        <AeroStateGroup onImported={() => setImports((count) => count + 1)} />
      ) : null}
    </>
  )
}

import type React from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { AiVaultScope } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  aiVaultWorktreeCompactPath,
  type AiVaultSessionWorktreeInfo
} from '../../../../../../shared/ai-vault/session-display/ai-vault-session-worktree'
import {
  aiVaultWorktreeStatusLabel,
  shouldShowAiVaultWorktreeStatusBadge
} from '@/lib/agent-session/resume/history/ai-vault-session-worktree-affordances'

export function WorktreeMetadataLines({
  worktreeInfo,
  vaultScope
}: {
  worktreeInfo: AiVaultSessionWorktreeInfo
  vaultScope: AiVaultScope
}): React.JSX.Element {
  const t = useTranslate()
  const compactPath = aiVaultWorktreeCompactPath(worktreeInfo.path)
  const pathLine =
    compactPath && compactPath !== worktreeInfo.label ? compactPath : worktreeInfo.path
  const showPathLine = Boolean(pathLine) && pathLine !== worktreeInfo.label

  return (
    <div className="grid min-w-0 gap-1 text-[11px] leading-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        {shouldShowAiVaultWorktreeStatusBadge(worktreeInfo.status, {
          vaultScope
        }) ? (
          <>
            <span className="shrink-0 text-[10px] font-medium uppercase tracking-[0.04em] text-muted-foreground">
              {aiVaultWorktreeStatusLabel(worktreeInfo.status, worktreeInfo.worktreeId, t)}
            </span>
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-px shrink-0 bg-border/80 align-middle"
            />
          </>
        ) : null}
        <span className="min-w-0 text-[12px] font-medium leading-4 text-foreground">
          {worktreeInfo.label}
        </span>
      </div>
      {showPathLine ? (
        <WorktreePathHint compactPath={pathLine} fullPath={worktreeInfo.path} />
      ) : null}
    </div>
  )
}

function WorktreePathHint({
  compactPath,
  fullPath
}: {
  compactPath: string
  fullPath: string
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="min-w-0 truncate font-mono text-[11px] leading-4 text-muted-foreground">
          {compactPath}
        </div>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="max-w-sm break-all font-mono text-xs">
        {fullPath}
      </TooltipContent>
    </Tooltip>
  )
}

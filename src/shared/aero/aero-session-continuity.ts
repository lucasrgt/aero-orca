import { z } from 'zod'

const sessionSchema = z.object({
  id: z.string().min(1),
  workspace: z.string().min(1),
  model: z.string().optional(),
  claudeSessionId: z.string().optional(),
  claudeFresh: z.boolean().optional(),
  events: z.array(z.unknown()).optional()
})

export function inspectAeroSession(raw: unknown, workspaces: ReadonlySet<string>) {
  const parsed = sessionSchema.safeParse(raw)
  if (!parsed.success) {
    return { valid: false as const, reason: 'Invalid session metadata' }
  }
  const session = parsed.data
  const provider = session.model?.startsWith('claude-')
    ? 'claude'
    : session.model?.startsWith('gpt-') || session.model?.startsWith('codex')
      ? 'codex'
      : 'unknown'
  const providerId = session.claudeSessionId?.trim()
  const reasons: string[] = []
  if (!workspaces.has(session.workspace)) {
    reasons.push('Workspace is not registered')
  }
  if (provider === 'unknown') {
    reasons.push('Provider requires explicit mapping')
  }
  if (!providerId || session.claudeFresh !== false) {
    reasons.push('No established provider session')
  }
  if (provider === 'codex' && providerId === session.id) {
    reasons.push('Codex provider identity matches the UI identity; recovery required')
  }
  return {
    valid: true as const,
    id: session.id,
    workspace: session.workspace,
    provider,
    legacyEventCount: session.events?.length ?? 0,
    continuity: reasons.length ? 'blocked' : 'candidate',
    verified: false as const,
    reasons
  }
}

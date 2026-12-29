export function normalizeBotProjectKey(project: string | null | undefined): string | null {
  const trimmed = project?.trim()
  return trimmed ? trimmed.toLowerCase() : null
}

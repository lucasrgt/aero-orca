import type { AeroStoreInput } from '../../shared/aero/aero-knowledge-edits'

export type ToolArgs = Record<string, unknown>

export function stringArg(args: ToolArgs, key: string): string | undefined {
  const value = args[key]
  return typeof value === 'string' ? value : undefined
}

export function requiredString(args: ToolArgs, key: string): string {
  const value = stringArg(args, key)
  if (value === undefined) {
    throw new Error(`${key} is required`)
  }
  return value
}

/** serde's `as_u64`: only a non-negative whole number counts, anything else falls back. */
export function countArg(args: ToolArgs, key: string, fallback: number): number {
  const value = args[key]
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback
}

export function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : undefined
}

export function storeInput(args: ToolArgs): AeroStoreInput {
  return {
    slug: requiredString(args, 'slug'),
    type: requiredString(args, 'type'),
    title: requiredString(args, 'title'),
    body: requiredString(args, 'body'),
    tags: stringList(args.tags) ?? [],
    provenance: requiredString(args, 'provenance'),
    evidence: stringArg(args, 'evidence'),
    decay: stringArg(args, 'decay')
  }
}

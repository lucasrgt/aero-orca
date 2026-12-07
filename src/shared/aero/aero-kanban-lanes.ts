export type AeroKanbanColumnRef = { id: string; title: string }

export type AeroKanbanLanes = { doing: string; review?: string; blocked?: string }

function findColumn(
  columns: readonly AeroKanbanColumnRef[],
  ids: readonly string[],
  words: readonly string[]
): string | undefined {
  return (
    columns.find((column) => ids.includes(column.id)) ??
    columns.find((column) => words.some((word) => column.title.toLowerCase().includes(word)))
  )?.id
}

/**
 * autopilot_runner.rs `resolve_columns`: where a run works and where a delivered card waits for its
 * evaluation, by column id and then by title. A board without a second column hosts no run.
 */
export function resolveAeroKanbanLanes(
  columns: readonly AeroKanbanColumnRef[]
): AeroKanbanLanes | undefined {
  const doing = findColumn(columns, ['doing'], ['doing', 'progress']) ?? columns[1]?.id
  if (doing === undefined) {
    return undefined
  }
  return {
    doing,
    review: findColumn(columns, ['review'], ['evaluat', 'review']),
    blocked: findColumn(columns, ['blocked'], ['block'])
  }
}

/** autopilot_merge.rs `done_column`: where a discarded or dismissed card goes. */
export function doneAeroKanbanColumn(columns: readonly AeroKanbanColumnRef[]): string | undefined {
  return (
    columns.find((column) => column.id === 'done') ??
    columns.find((column) => column.title.toLowerCase().includes('done')) ??
    columns.at(-1)
  )?.id
}

export const AERO_PROJECT_ORDER_MAX = 1000

/**
 * credit.rs `order_by_priority`: the projects the owner ordered first, in that order, then the others
 * as they came. It only orders what it is given: a listed project that is not among `roots` stays out.
 */
export function orderAeroProjects(
  roots: readonly string[],
  order: readonly string[] | undefined,
  keyOf: (root: string) => string
): string[] {
  const place = (root: string) => {
    const index = order?.indexOf(keyOf(root)) ?? -1
    return index === -1 ? Number.MAX_SAFE_INTEGER : index
  }
  return roots.toSorted((a, b) => place(a) - place(b))
}

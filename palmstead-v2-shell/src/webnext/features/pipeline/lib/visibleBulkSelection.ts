/** Only records visible in the current verified register are action targets. */
export function visibleBulkSelection<T extends { id: string }>(
  visible: readonly T[], selected: ReadonlySet<string>,
): T[] {
  return visible.filter(row => selected.has(row.id));
}

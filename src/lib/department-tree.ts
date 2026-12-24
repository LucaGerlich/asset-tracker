interface DepartmentNode {
  id: string;
  parentId: string | null;
}

/**
 * A department's id followed by the ids of everything below it. Each department
 * is listed once, so a loop in stored data cannot make the walk run forever.
 * Shared by the server and the department form.
 */
export function getDescendantIds(
  departments: readonly DepartmentNode[],
  rootId: string,
): string[] {
  const childrenOf = new Map<string, string[]>();
  for (const { id, parentId } of departments) {
    if (!parentId) continue;
    childrenOf.set(parentId, [...(childrenOf.get(parentId) ?? []), id]);
  }

  // A Set also visits the entries added while it is being iterated
  const found = new Set([rootId]);
  for (const id of found) {
    for (const childId of childrenOf.get(id) ?? []) found.add(childId);
  }
  return [...found];
}

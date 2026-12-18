// Task dependencies (Asana-style "waiting on"), pure rules shared by the server and the tests.
// A TaskDependency says: taskId waits on blockerId. autoComplete: when every blocker of the waiting task is
// Complete (and it has no open customer dependency) the waiting task completes itself (Manas, 18 Dec).

export type DepEdge = { taskId: string; blockerId: string; autoComplete?: boolean };

/** True when "taskId waits on blockerId" would close a loop (or points at itself). */
export function wouldCycle(edges: DepEdge[], taskId: string, blockerId: string): boolean {
  if (taskId === blockerId) return true;
  const waitsOn = new Map<string, string[]>();
  for (const e of edges) (waitsOn.get(e.taskId) ?? waitsOn.set(e.taskId, []).get(e.taskId)!).push(e.blockerId);
  // Loop if the blocker already (transitively) waits on the task.
  const seen = new Set<string>();
  const stack = [blockerId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === taskId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(waitsOn.get(id) ?? []));
  }
  return false;
}

/**
 * Which tasks complete themselves after `completed` tasks reach Complete. Follows chains (A done -> B auto
 * completes -> C auto completes). A waiting task completes only if at least one of its edges is auto,
 * every blocker is Complete, and it has no open customer dependency.
 */
export function autoCompleteChain(
  completed: string[], edges: DepEdge[], isComplete: (id: string) => boolean, hasOpenCustomerDep: (id: string) => boolean = () => false,
): { taskId: string; because: string }[] {
  const done = new Set<string>(completed); // the tasks just completed count as complete
  const out: { taskId: string; because: string }[] = [];
  const blockersOf = new Map<string, DepEdge[]>();
  for (const e of edges) (blockersOf.get(e.taskId) ?? blockersOf.set(e.taskId, []).get(e.taskId)!).push(e);
  const complete = (id: string) => done.has(id) || isComplete(id);
  let frontier = [...new Set(completed)];
  for (let guard = 0; frontier.length && guard < 1000; guard++) {
    const next: string[] = [];
    for (const b of frontier) {
      for (const e of edges) {
        if (e.blockerId !== b || !e.autoComplete || complete(e.taskId)) continue;
        const all = blockersOf.get(e.taskId)!;
        if (!all.every((x) => complete(x.blockerId)) || hasOpenCustomerDep(e.taskId)) continue;
        done.add(e.taskId);
        out.push({ taskId: e.taskId, because: b });
        next.push(e.taskId);
      }
    }
    frontier = next;
  }
  return out;
}

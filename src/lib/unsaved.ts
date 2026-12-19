// Unsaved-changes guard (Manas, 19 Dec): "I've done some editing; without saving, if I'm moving away, it should alert me."
// Client-side state shared by src/components/UnsavedGuard.tsx and any component that navigates by code
// (call confirmLeave() first, as the program switcher does). Components can also mark themselves dirty or clean.
let lastEdit = 0; // time of the newest edit not yet covered by a successful save; 0 = clean
let pending = 0; // save requests in flight
const owners = new Set<string>(); // components that declared unsaved state with markDirty(key)

export const MESSAGE = "You have unsaved changes on this page. Leave without saving?";

export function noteEdit() { lastEdit = Date.now(); }
export function markDirty(key: string, dirty = true) { if (dirty) owners.add(key); else owners.delete(key); }
export function markAllClean() { lastEdit = 0; owners.clear(); }
export const isDirty = () => lastEdit > 0 || pending > 0 || owners.size > 0;

/** Called around a save request: an OK answer to a save that started after the last edit makes the page clean. */
export function saveStarted(): (ok: boolean) => void {
  const t = Date.now();
  pending++;
  return (ok) => {
    pending = Math.max(0, pending - 1);
    if (ok && lastEdit && lastEdit <= t) lastEdit = 0;
  };
}

/** true when it's fine to leave: nothing unsaved, or the user said leave. */
export function confirmLeave(): boolean {
  if (!isDirty()) return true;
  const ok = window.confirm(MESSAGE);
  if (ok) markAllClean();
  return ok;
}

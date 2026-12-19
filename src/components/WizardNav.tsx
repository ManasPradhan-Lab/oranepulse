"use client";
// Program Setup wizard: Back, Save and Next, shown at the top and the bottom of every step (Manas 19 Dec).
// Save submits the step's own form (marked data-wizard-save) or saves its grid. Next saves first when something on
// the step is unsaved, then moves on; a failed save stays on the step with its message.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

const KEY = "pulse:wizard-next";

function stepParts() {
  const form = document.querySelector<HTMLFormElement>(".setup-body form[data-wizard-save]");
  const grid = document.querySelector<HTMLElement>(".setup-body .sg");
  return { form, grid };
}

export function WizardNav({ back, next, nextLabel, finish, canSave }: { back?: string; next?: string; nextLabel: string; finish?: string; canSave?: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const { form } = stepParts();
    if (form) form.addEventListener("input", () => { form.dataset.dirty = "true"; });
    // after a form save redirected back here: carry on to the step Next asked for, unless the save reported an error
    const pending = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { to: string; at: number } | null;
    if (pending) {
      sessionStorage.removeItem(KEY);
      if (!params.get("e") && Date.now() - pending.at < 15000) router.push(pending.to);
    }
  }, [params, router]);

  function save(then?: string) {
    const { form, grid } = stepParts();
    if (grid) {
      if (grid.dataset.dirty !== "true") { if (then) router.push(then); return; }
      setBusy(true);
      window.dispatchEvent(new CustomEvent("pulse:grid-save", {
        detail: (ok: boolean) => { setBusy(false); if (ok && then) router.push(then); },
      }));
      return;
    }
    if (form) {
      if (then && form.dataset.dirty !== "true") { router.push(then); return; }
      if (then) sessionStorage.setItem(KEY, JSON.stringify({ to: then, at: Date.now() }));
      setBusy(true);
      form.requestSubmit();
      return;
    }
    if (then) router.push(then);
  }

  const target = next ?? finish;
  return (
    <div className="setup-nav">
      {back && <Link className="btn" href={back}>Back</Link>}
      <span className="grow" />
      {canSave && <button type="button" className="btn" onClick={() => save()} disabled={busy}>{busy ? "Saving…" : "Save"}</button>}
      {target && <button type="button" className="btn primary" onClick={() => save(target)} disabled={busy}>{next ? nextLabel : "Finish"}</button>}
    </div>
  );
}

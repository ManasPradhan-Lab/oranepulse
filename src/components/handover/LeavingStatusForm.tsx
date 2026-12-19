"use client";
// The resource's Change Status form. Choosing Resigned or Exited first asks "Who is the replacement resource?"
// (ReplacementDialog); the pick goes to the server in the hidden replacementId field.
import { useRef, useState, type ReactNode } from "react";
import { needsReplacement } from "@/lib/handover";
import { STAFF_STATUS } from "@/lib/people";
import { ReplacementDialog } from "./ReplacementDialog";

export function LeavingStatusForm({ action, resourceId, current, children, className }: {
  action: (f: FormData) => void | Promise<void>; resourceId: string; current: string; children: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const pass = useRef(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [repl, setRepl] = useState("");
  return (
    <form ref={ref} action={action} className={className} onSubmit={(e) => {
      if (pass.current) { pass.current = false; return; }
      const to = String(new FormData(e.currentTarget).get("status") ?? "");
      if (needsReplacement(current, to)) { e.preventDefault(); setAsking(to); }
    }}>
      <input type="hidden" name="replacementId" value={repl} />
      {children}
      {asking && (
        <ReplacementDialog from={{ resourceId }} what={`marked ${STAFF_STATUS[asking as keyof typeof STAFF_STATUS]?.label ?? asking}`} confirmLabel="Hand Over and Save"
          onCancel={() => setAsking(null)}
          onConfirm={(id) => {
            setRepl(id ?? "");
            setAsking(null);
            pass.current = true;
            // let the hidden field render before submitting
            setTimeout(() => ref.current?.requestSubmit(), 0);
          }} />
      )}
    </form>
  );
}

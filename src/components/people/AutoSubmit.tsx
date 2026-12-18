"use client";
// A GET filter form that applies as soon as a select changes (and on Enter in a text box). Clears the module when the stream changes.
export function AutoSubmit({ children, className = "form-row filters" }: { children: React.ReactNode; className?: string }) {
  return (
    <form
      className={className}
      onChange={(e) => {
        const t = e.target as unknown as HTMLInputElement;
        if (t.tagName !== "SELECT") return;
        const f = e.currentTarget;
        if (t.name === "p" || t.name === "s") { const m = f.elements.namedItem("mod") as HTMLSelectElement | null; if (m) m.value = ""; }
        if (t.name === "p") { const s = f.elements.namedItem("s") as HTMLSelectElement | null; if (s) s.value = ""; }
        f.requestSubmit();
      }}
    >
      {children}
    </form>
  );
}

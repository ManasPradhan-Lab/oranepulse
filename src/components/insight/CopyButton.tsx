"use client";
import { useState } from "react";

/** Copies the text of an element (report drafts) to the clipboard. */
export function CopyButton({ targetId }: { targetId: string }) {
  const [done, setDone] = useState("");
  return (
    <button type="button" className="btn" onClick={() => {
      const t = document.getElementById(targetId)?.innerText ?? "";
      navigator.clipboard?.writeText(t).then(() => setDone("Copied"), () => setDone("Copy blocked"));
      setTimeout(() => setDone(""), 2000);
    }}>{done || "Copy Text"}</button>
  );
}

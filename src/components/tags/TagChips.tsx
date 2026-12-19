// Read-only tag chips for lists (each links to the tag search).
import Link from "next/link";
import { tagHref } from "@/lib/tags";

export function TagChips({ tags }: { tags: { label: string }[] | string[] | undefined }) {
  if (!tags?.length) return null;
  return (
    <span className="tag-list">
      {tags.map((t) => { const l = typeof t === "string" ? t : t.label; return <Link key={l} className="tag" href={tagHref(l)}>#{l}</Link>; })}
    </span>
  );
}

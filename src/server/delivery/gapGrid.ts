"use server";
// Gap entry grid (Manas 19 Dec: "gap id filling can be a grid horizontal for fast entry"). The browser sends every
// filled row; rows match by Pulse id, then by Gap ID inside the program, so saving twice never duplicates.
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { parseDateInput } from "@/lib/dates";
import { docName, matchDoc } from "@/lib/docMatch";
import { programAction } from "./context";
import { logNote } from "./log";

const Row = z.object({
  id: z.string().optional(), frd: z.string().optional(), gapCode: z.string().optional(), title: z.string().optional(), owner: z.string().optional(),
  gapType: z.string().optional(), priority: z.string().optional(), milestone: z.string().optional(), due: z.string().optional(), detail: z.string().optional(),
  sourceDoc: z.string().optional(), area: z.string().optional(), asIs: z.string().optional(), toBe: z.string().optional(), resolution: z.string().optional(),
  status: z.string().optional(),
});
export type GapGridRow = z.infer<typeof Row>;
const t = (s: string | undefined, n: number) => (s?.trim() ? s.trim().slice(0, n) : null);
const PRIO: Record<string, string> = { h: "High", high: "High", m: "Medium", med: "Medium", medium: "Medium", l: "Low", low: "Low" };

export async function saveGapGrid(input: { programId: string; frdId?: string; rows: GapGridRow[] }) {
  const v = z.object({ programId: z.string(), frdId: z.string().optional(), rows: z.array(Row).max(2000) }).parse(input);
  const { program, may, user } = await programAction(v.programId);
  if (!may.req.edit) return { ok: false as const, errors: ["You cannot edit Gaps in this program."], added: 0, updated: 0 };
  const [frds, milestones, gaps] = await Promise.all([
    db.frd.findMany({ where: { module: { stream: { programId: program.id } } }, select: { id: true, ref: true, title: true } }),
    db.milestone.findMany({ where: { programId: program.id }, select: { id: true, code: true, ref: true, name: true } }),
    db.gap.findMany({ where: { frd: { module: { stream: { programId: program.id } } } }, select: { id: true, gapCode: true } }),
  ]);
  const docRows = await db.document.findMany({
    where: { programId: program.id, vault: "PROJECT" },
    select: { id: true, ref: true, title: true, linkedType: true, linkedId: true, frd: { select: { id: true } }, versions: { orderBy: { version: "desc" }, take: 1, select: { fileName: true } } },
  });
  const docs = docRows.map((d) => ({ id: d.id, ref: d.ref, title: d.title, file: d.versions[0]?.fileName ?? null, frdId: d.frd?.id ?? (d.linkedType === "FRD" ? d.linkedId : null) }));
  const errors: string[] = [];
  const work: { line: number; id: string | null; data: Record<string, unknown>; frdId: string; gapCode: string }[] = [];
  const seen = new Map<string, number>();
  v.rows.forEach((r, i) => {
    const line = i + 1;
    if (![r.gapCode, r.title, r.owner, r.gapType, r.priority, r.milestone, r.due, r.detail, r.sourceDoc, r.area, r.asIs, r.toBe, r.resolution, r.status].some((x) => x?.trim())) return; // blank row
    // Requirement is optional in the register layout: TO-BE, then AS-IS, then Area names the Gap when it is empty.
    const gapCode = t(r.gapCode, 40), title = t(r.title, 500) ?? t(r.toBe, 500) ?? t(r.asIs, 500) ?? t(r.area, 500);
    if (!gapCode) { errors.push(`Row ${line}: Gap ID is missing`); return; }
    if (!title) { errors.push(`Row ${line}: write the Requirement or TO-BE`); return; }
    const k = gapCode.toLowerCase();
    if (seen.has(k)) { errors.push(`Row ${line}: Gap ID ${gapCode} is also on row ${seen.get(k)}`); return; }
    seen.set(k, line);
    // FRD: the open FRD, else the FRD column, else a Source Document that names an FRD (its ref or title).
    const find = (q: string) => frds.find((f) => f.id === q || f.ref?.toLowerCase() === q || f.title.toLowerCase() === q);
    const fq = r.frd?.trim().toLowerCase();
    const sq = r.sourceDoc?.trim().toLowerCase();
    const src = matchDoc(r.sourceDoc, docs) as (typeof docs)[number] | null; // Source Document linked to a file in Documents
    const frd = v.frdId ? frds.find((f) => f.id === v.frdId) : fq ? find(fq) : src?.frdId ? frds.find((f) => f.id === src.frdId) : sq ? find(sq) : frds.length === 1 ? frds[0] : undefined;
    if (!frd) { errors.push(`Row ${line}: ${fq ? `FRD "${r.frd}" not found` : "pick the FRD"}`); return; }
    const mq = r.milestone?.trim().toLowerCase();
    const ms = mq ? milestones.find((m) => m.ref?.toLowerCase() === mq || m.code.toLowerCase() === mq || `${m.code} ${m.name}`.toLowerCase() === mq) : null;
    if (mq && !ms) { errors.push(`Row ${line}: milestone "${r.milestone}" not found`); return; }
    const due = r.due?.trim() ? parseDateInput(r.due) : null;
    if (r.due?.trim() && !due) { errors.push(`Row ${line}: due date "${r.due}" not understood`); return; }
    const pr = r.priority?.trim() ? PRIO[r.priority.trim().toLowerCase()] : null;
    if (r.priority?.trim() && !pr) { errors.push(`Row ${line}: priority "${r.priority}" (use High, Medium or Low)`); return; }
    const existing = (r.id && gaps.find((g) => g.id === r.id)) || gaps.find((g) => g.gapCode.toLowerCase() === k);
    if (existing && r.id && existing.id !== r.id) { errors.push(`Row ${line}: Gap ID ${gapCode} is already used`); return; }
    work.push({
      line, id: existing?.id ?? null, frdId: frd.id, gapCode,
      data: {
        title, owner: t(r.owner, 120), gapType: t(r.gapType, 60), priority: pr, milestoneId: ms?.id ?? null, due, detail: t(r.detail, 4000),
        sourceDoc: src ? docName(src).slice(0, 300) : t(r.sourceDoc, 300), sourceDocId: src?.id ?? null, area: t(r.area, 200), asIs: t(r.asIs, 4000), toBe: t(r.toBe, 4000), resolution: t(r.resolution, 4000), sourceStatus: t(r.status, 120),
      },
    });
  });
  if (errors.length) return { ok: false as const, errors, added: 0, updated: 0 };
  let added = 0, updated = 0;
  await db.$transaction(async (tx) => {
    for (const w of work) {
      if (w.id) { await tx.gap.update({ where: { id: w.id }, data: { ...w.data, gapCode: w.gapCode, frdId: w.frdId } }); updated++; }
      else {
        const g = await tx.gap.create({ data: { id: `GAP-${randomUUID().slice(0, 8)}`, frdId: w.frdId, gapCode: w.gapCode, ...(w.data as { title: string }) } });
        await logNote({ programId: program.id, entity: "GAP", entityId: g.id, userId: user.id, text: "Gap created in the grid.", kind: "STATUS" }, tx);
        added++;
      }
    }
  });
  await audit("GAPS_GRID_SAVED", { userId: user.id, entity: "Program", entityId: program.id, detail: { added, updated } });
  revalidatePath(`/programs/${program.code}/requirements`);
  return { ok: true as const, errors: [], added, updated };
}

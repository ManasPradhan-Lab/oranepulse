import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { BLANK_ON_DELETE, PERSONAL_ON_DELETE, USER_REF } from "@/lib/userRefs";

describe("user delete covers every user-id field", () => {
  it("each plain user-id column is blanked or removed", () => {
    const listed = new Set([...BLANK_ON_DELETE, ...PERSONAL_ON_DELETE].map(([m, f]) => `${m}.${f}`));
    const missing: string[] = [];
    for (const m of Prisma.dmmf.datamodel.models) {
      const fk = new Set(m.fields.flatMap((f) => f.relationFromFields ?? []));
      for (const f of m.fields) if (f.kind === "scalar" && f.type === "String" && USER_REF.test(f.name) && !fk.has(f.name) && !listed.has(`${m.name}.${f.name}`)) missing.push(`${m.name}.${f.name}`);
    }
    expect(missing).toEqual([]);
  });
  it("blanked fields are optional and personal ones exist", () => {
    const byName = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
    for (const [m, f] of BLANK_ON_DELETE) expect(byName.get(m)?.fields.find((x) => x.name === f)?.isRequired, `${m}.${f}`).toBe(false);
    for (const [m, f] of PERSONAL_ON_DELETE) expect(byName.get(m)?.fields.some((x) => x.name === f), `${m}.${f}`).toBe(true);
  });
});

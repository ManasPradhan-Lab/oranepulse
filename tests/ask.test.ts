import { describe, expect, it } from "vitest";
import { checkCitations, intent, rank, refsIn, tokens } from "@/server/ask/rank";

const docs = [
  { ref: "2001-TSK-0042", type: "TASK", title: "GR posting retest", text: "MM plant 1100 goods receipt", url: "/tasks/a" },
  { ref: "2001-DEP-012", type: "DEPENDENCY", title: "Vendor master data", text: "Customer to share vendor master file", url: "/x" },
  { ref: "2001-RSK-003", type: "RISK", title: "Data migration risk", text: "Master data quality", url: "/y" },
];

describe("Ask Pulse ranking", () => {
  it("expands synonyms and drops stop words", () => {
    expect(tokens("Why is EEP late?")).toEqual(expect.arrayContaining(["eep", "late", "overdue"]));
    expect(tokens("what is the")).toEqual([]);
  });
  it("detects intents", () => {
    expect(intent("what's blocked on the customer")).toBe("BLOCKED");
    expect(intent("which tasks are overdue")).toBe("LATE");
    expect(intent("hello")).toBeNull();
  });
  it("ranks by words and exact references", () => {
    expect(rank(docs, "vendor master", 2)[0].ref).toBe("2001-DEP-012");
    expect(rank(docs, "status of TSK-42", 1)[0].ref).toBe("2001-TSK-0042");
    expect(refsIn("see 2001-TSK-0042 and FG-PS-001")).toEqual(["2001-TSK-0042", "FG-PS-001"]);
  });
  it("drops citations outside the retrieved set", () => {
    const r = checkCitations("Late because of [2001-DEP-012] and [2001-TSK-9999].", ["2001-DEP-012"]);
    expect(r.cited).toEqual(["2001-DEP-012"]);
    expect(r.text).toBe("Late because of [2001-DEP-012] and .");
  });
});

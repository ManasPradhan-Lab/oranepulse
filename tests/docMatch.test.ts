import { describe, expect, it } from "vitest";
import { matchDoc } from "@/lib/docMatch";

const docs = [
  { id: "a", ref: "2003-DOC-0002", title: "SEMS FRD DOCUMENT", file: "PS_FRD_ASSET_SETTLEMENT.pdf" },
  { id: "b", ref: "2003-DOC-0003", title: "Workshop notes", file: "PS_Workshop_1.docx" },
  { id: "c", ref: "2003-DOC-0004", title: "Workshop notes 2", file: "PS_Workshop_2.docx" },
];

describe("matchDoc (Gap Source Document)", () => {
  it("matches file name with or without extension, any case", () => {
    expect(matchDoc("ps_frd_asset_settlement.pdf", docs)?.id).toBe("a");
    expect(matchDoc("PS_FRD_ASSET_SETTLEMENT", docs)?.id).toBe("a");
  });
  it("matches title and reference", () => {
    expect(matchDoc("sems frd document", docs)?.id).toBe("a");
    expect(matchDoc("2003-DOC-0003", docs)?.id).toBe("b");
  });
  it("takes a shortened name when only one file starts with it", () => {
    expect(matchDoc("PS_FRD_ASSET_SET", docs)?.id).toBe("a");
    expect(matchDoc("PS_Workshop", docs)).toBeNull(); // two files start with it
  });
  it("returns null for empty or unknown text", () => {
    expect(matchDoc("", docs)).toBeNull();
    expect(matchDoc("Email from customer", docs)).toBeNull();
  });
});

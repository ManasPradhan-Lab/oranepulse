import { describe, expect, it } from "vitest";
import { groupSeats } from "@/server/people/openSeats";
import { isPlaceholder } from "@/lib/personSync";

describe("open positions", () => {
  it("are told apart from people by name", () => {
    expect(["Open Position", "open position 2", "TBD", "Vacant", "To be hired"].every(isPlaceholder)).toBe(true);
    expect(["Openshaw Rao", "Priya Nair"].some(isPlaceholder)).toBe(false);
  });
  it("group by designation, blank = Consultant", () => {
    const g = groupSeats([{ designation: "AI Engineer" }, { designation: " AI Engineer " }, { designation: null }, { designation: "PMO" }]);
    expect([...g].map(([d, l]) => [d, l.length])).toEqual([["AI Engineer", 2], ["Consultant", 1], ["PMO", 1]]);
  });
});

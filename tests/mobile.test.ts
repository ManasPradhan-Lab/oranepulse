import { describe, expect, it } from "vitest";
import { isPhone, phoneLanding } from "@/lib/mobile";
import { briefTextPure } from "@/lib/mobileBrief";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15";

describe("mobile landing", () => {
  it("knows phones from tablets and desktops", () => {
    expect(isPhone(IPHONE)).toBe(true);
    expect(isPhone(ANDROID)).toBe(true);
    expect(isPhone(IPAD)).toBe(false);
    expect(isPhone(MAC)).toBe(false);
    expect(isPhone(null)).toBe(false);
  });
  it("sends phones to /m except contractors", () => {
    expect(phoneLanding(IPHONE, "/")).toBe("/m");
    expect(phoneLanding(IPHONE, "/dashboards/module")).toBe("/m");
    expect(phoneLanding(IPHONE, "/timesheets")).toBe("/timesheets");
    expect(phoneLanding(MAC, "/")).toBe("/");
  });
});

describe("morning brief text", () => {
  it("lists only what is there", () => {
    expect(briefTextPure({ overdue: 2, today: 1, meetings: 1, waiting: 0 })).toBe("2 overdue · 1 due today · 1 meeting");
    expect(briefTextPure({ overdue: 0, today: 0, meetings: 3, waiting: 1 })).toBe("3 meetings · 1 waiting on others");
    expect(briefTextPure({ overdue: 0, today: 0, meetings: 0, waiting: 0 })).toBeNull();
  });
});

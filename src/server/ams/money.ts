// Money display for the Change Board. Amounts are in the program's currency.
export function fmtMoney(n: number | null | undefined, currency = "USD"): string {
  const v = Number(n ?? 0);
  if (currency === "INR") {
    const a = Math.abs(v), s = v < 0 ? "−" : "";
    if (a >= 1e7) return `${s}₹${+(a / 1e7).toFixed(2)} Cr`;
    if (a >= 1e5) return `${s}₹${+(a / 1e5).toFixed(2)} L`;
    return `${s}₹${Math.round(a).toLocaleString("en-IN")}`;
  }
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);
  } catch {
    return `${currency} ${Math.round(v).toLocaleString("en-US")}`;
  }
}

const ZONE: Record<number, string> = { 0: "UTC", 180: "EAT", 330: "IST", 240: "GST" };
/** Date and time in the contract's zone (business hours are counted there), e.g. "18 Dec, 14:05 EAT". */
export function when(d: Date | null | undefined, offsetMin = 180) {
  if (!d) return "–";
  const x = new Date(+d + offsetMin * 60_000);
  const z = ZONE[offsetMin] ?? `UTC${offsetMin >= 0 ? "+" : "−"}${String(Math.floor(Math.abs(offsetMin) / 60)).padStart(2, "0")}:${String(Math.abs(offsetMin) % 60).padStart(2, "0")}`;
  return `${x.toLocaleString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" })}, ${x.toISOString().slice(11, 16)} ${z}`;
}

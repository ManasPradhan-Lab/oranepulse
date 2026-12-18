"use client";
export function PrintNow() {
  return <button className="btn primary noprint" onClick={() => window.print()} style={{ float: "right" }}>Print / Save as PDF</button>;
}

import { requireUser } from "@/lib/auth";
import { APP_VERSION, VERSIONS } from "@/lib/version";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Version History · Orane Pulse" };

export default async function Versions() {
  await requireUser();
  return (
    <>
      <div className="crumbs">About</div>
      <div className="page-head"><h1>Version History</h1><span className="muted">You are on {APP_VERSION}</span></div>
      {VERSIONS.filter((v) => v.changes.length).map((v) => (
        <section className="widget" key={v.version}>
          <h3>{v.version} · {v.title} <span className="muted small">{v.version === "Unreleased" ? "" : formatDate(new Date(v.date + "T00:00:00Z"))}</span></h3>
          <ul>{v.changes.map((c) => <li key={c}>{c}</li>)}</ul>
        </section>
      ))}
    </>
  );
}

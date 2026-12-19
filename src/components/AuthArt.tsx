import Image from "next/image";

/* Left half of the full-page sign-in (Manas, 19 Dec): the Orane logo over an original drawing of a programme plan
   (Gantt bars, milestones, dependency links, an S-curve). Pure SVG, no stock images, so it stays sharp at any size. */

const ROWS: { y: number; x: number; w: number; done: number; c: string }[] = [
  { y: 150, x: 90, w: 220, done: 1, c: "#00a3e4" },
  { y: 200, x: 250, w: 260, done: 1, c: "#00a3e4" },
  { y: 250, x: 200, w: 180, done: 0.8, c: "#38c6f4" },
  { y: 300, x: 420, w: 300, done: 0.55, c: "#38c6f4" },
  { y: 350, x: 360, w: 200, done: 0.3, c: "#7fdcfb" },
  { y: 400, x: 600, w: 260, done: 0.1, c: "#7fdcfb" },
  { y: 450, x: 520, w: 180, done: 0, c: "#a9e8fd" },
  { y: 500, x: 760, w: 220, done: 0, c: "#a9e8fd" },
  { y: 550, x: 680, w: 300, done: 0, c: "#a9e8fd" },
];
const LINKS: [number, number][] = [[0, 1], [1, 3], [2, 4], [3, 5], [4, 6], [5, 7], [6, 8]];
const MILESTONES = [{ x: 520, y: 200 }, { x: 730, y: 300 }, { x: 990, y: 550 }];

export function AuthArt() {
  return (
    <aside className="auth-art">
      <svg className="auth-art-bg" viewBox="0 0 1100 900" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="aa-sky" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0b2a4a" />
            <stop offset="0.6" stopColor="#0a3f6b" />
            <stop offset="1" stopColor="#005d8f" />
          </linearGradient>
        </defs>
        <rect width="1100" height="900" fill="url(#aa-sky)" />
      </svg>
      <svg className="auth-art-plan" viewBox="0 60 1100 820" preserveAspectRatio="xMidYMax meet" role="img" aria-label="A programme plan drawn as a Gantt chart">
        <defs>
          <linearGradient id="aa-curve" x1="0" x2="1">
            <stop offset="0" stopColor="#00a3e4" stopOpacity="0" />
            <stop offset="0.3" stopColor="#00a3e4" stopOpacity="0.9" />
            <stop offset="1" stopColor="#7fdcfb" />
          </linearGradient>
          <pattern id="aa-grid" width="60" height="50" patternUnits="userSpaceOnUse">
            <path d="M60 0V50M0 50H60" fill="none" stroke="#ffffff" strokeOpacity="0.06" />
          </pattern>
        </defs>
        <rect y="60" width="1100" height="820" fill="url(#aa-grid)" />
        {/* timeline header: month ticks */}
        {Array.from({ length: 16 }, (_, i) => (
          <g key={i}>
            <line x1={60 + i * 60} x2={60 + i * 60} y1={110} y2={600} stroke="#fff" strokeOpacity={i % 3 === 0 ? 0.12 : 0.05} />
            <rect x={64 + i * 60} y={96} width={40} height={4} rx={2} fill="#fff" fillOpacity={0.18} />
          </g>
        ))}
        {/* today line */}
        <line x1={560} x2={560} y1={86} y2={620} stroke="#ffb547" strokeWidth={2} strokeDasharray="6 6" />
        <circle cx={560} cy={86} r={5} fill="#ffb547" />
        {/* dependency links */}
        {LINKS.map(([a, b], i) => {
          const s = ROWS[a], t = ROWS[b];
          const x1 = s.x + s.w, y1 = s.y + 9, x2 = t.x, y2 = t.y + 9, mx = Math.max(x1 + 14, x2 - 14);
          return <path key={i} d={`M${x1} ${y1}H${mx}V${y2}H${x2 - 4}`} fill="none" stroke="#fff" strokeOpacity={0.35} strokeWidth={1.5} />;
        })}
        {/* task bars with progress */}
        {ROWS.map((r, i) => (
          <g key={i}>
            <rect x={20} y={r.y + 4} width={50} height={10} rx={5} fill="#fff" fillOpacity={0.14} />
            <rect x={r.x} y={r.y} width={r.w} height={18} rx={9} fill={r.c} fillOpacity={0.28} />
            {r.done > 0 && <rect x={r.x} y={r.y} width={r.w * r.done} height={18} rx={9} fill={r.c} />}
          </g>
        ))}
        {/* milestones */}
        {MILESTONES.map((m, i) => (
          <rect key={i} x={m.x - 10} y={m.y - 1} width={20} height={20} transform={`rotate(45 ${m.x} ${m.y + 9})`} fill="#ffb547" stroke="#0b2a4a" strokeWidth={3} />
        ))}
        {/* S-curve: planned vs actual */}
        <path d="M40 840 C 300 835, 420 760, 560 700 S 860 640, 1080 630" fill="none" stroke="#fff" strokeOpacity={0.25} strokeWidth={2} strokeDasharray="5 7" />
        <path d="M40 845 C 280 842, 420 785, 560 728" fill="none" stroke="url(#aa-curve)" strokeWidth={4} strokeLinecap="round" />
        <circle cx={560} cy={728} r={7} fill="#7fdcfb" stroke="#0b2a4a" strokeWidth={3} />
        {/* RAG dots */}
        {["#22a06b", "#22a06b", "#e2b203", "#22a06b", "#e34935"].map((c, i) => (
          <circle key={i} cx={980} cy={150 + i * 50 + 9} r={6} fill={c} fillOpacity={0.9} />
        ))}
      </svg>
      <div className="auth-art-copy">
        <div className="auth-logo"><Image src="/orane-logo.png" alt="Orane" width={168} height={41} priority /></div>
        <h2>Orane Pulse</h2>
        <p>Delivery Hub for programmes, projects and the people who run them.</p>
        <ul>
          <li>Plans, milestones and dependencies in one place</li>
          <li>Live progress, risks and RAG status</li>
          <li>Team, timesheets and documents together</li>
        </ul>
      </div>
    </aside>
  );
}

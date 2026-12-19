"use client";
// Resource › Allocation › "Add to a Program". Manas (19 Dec): the Module dropdown lists only the modules of the program
// picked beside it, and every control sits on one line.
import { useState } from "react";
import { MasterSelect } from "@/components/masters/MasterSelect";

type Prog = { id: string; label: string; modules: { id: string; label: string }[] };

export function AddAllocationForm({ action, resourceId, programs, projectRoles, free, hideModule = false }: {
  action: (form: FormData) => void | Promise<void>;
  resourceId: string;
  programs: Prog[];
  projectRoles: string[];
  free: number;
  /** General Management (either level): allocations carry no module, so no Module box. */
  hideModule?: boolean;
}) {
  const [programId, setProgramId] = useState(programs[0]?.id ?? "");
  const mods = programs.find((p) => p.id === programId)?.modules ?? [];
  return (
    <form action={action} className="form-row rp-addrow">
      <input type="hidden" name="resourceId" value={resourceId} />
      <select name="programId" aria-label="Program" value={programId} onChange={(e) => setProgramId(e.target.value)}>
        {programs.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
      {/* key: a new program gives a fresh Module box, so an old program's module can't be sent. */}
      {!hideModule && <select key={programId} name="moduleId" aria-label="Module" defaultValue="" disabled={!mods.length}>
        <option value="">{mods.length ? "Module (Optional)" : "No Modules in This Program"}</option>
        {mods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>}
      <MasterSelect name="projectRole" options={projectRoles} current={null} blank="Project Role" aria-label="Project Role" />
      <span className="rp-pctcell"><input name="pct" type="number" min={5} max={free} step={5} defaultValue={free} className="rp-pct" aria-label="Allocation %" /> %</span>
      <button className="btn primary">Allocate</button>
    </form>
  );
}

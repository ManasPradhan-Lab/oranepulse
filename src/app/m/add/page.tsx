import { requireUser } from "@/lib/auth";
import { DateInput } from "@/components/DateInput";
import { SubmitButton } from "@/components/SubmitButton";
import { addTargets } from "@/server/mobile/data";
import { quickAddTask } from "@/server/mobile/actions";

export const metadata = { title: "Add Task · Pulse" };

export default async function QuickAdd({ searchParams }: { searchParams: Promise<{ e?: string; title?: string; moduleId?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const targets = await addTargets(user);
  return (
    <>
      <h1>Add Task</h1>
      {sp.e && <p className="mb-note err">{sp.e.slice(0, 200)}</p>}
      {targets.length ? (
        <form action={quickAddTask} className="mb-form">
          <label>What needs doing<textarea name="title" required rows={3} defaultValue={sp.title} placeholder="e.g. Send the cutover checklist to the customer" /></label>
          <label>Where
            <select name="moduleId" defaultValue={sp.moduleId}>
              {targets.map((p) => <optgroup key={p.id} label={`${p.number} ${p.code}`}>{p.modules.map((m) => <option key={m.id} value={m.id}>{p.code} · {m.code} {m.name}</option>)}</optgroup>)}
            </select>
          </label>
          <div className="mb-dates"><DateInput name="due" label="Due " /></div>
          <p className="small muted" style={{ margin: 0 }}>It is assigned to you. Type the due date as DDMM, e.g. 2412.</p>
          <SubmitButton>Add Task</SubmitButton>
        </form>
      ) : <p className="mb-empty">You aren&apos;t on a program where you can add tasks yet.</p>}
    </>
  );
}

"use client";
// Program page "More" menu (Manas 19 Dec): the admin actions live here instead of a row of buttons, grouped, each
// shown only to the roles allowed to use it. The Excel actions open a dialog on the page; the rest open their screen.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { uploadImport } from "@/server/import/actions";
import { SubmitButton } from "@/components/SubmitButton";

type Dlg = "download" | "update" | "import" | null;
const XLSX = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function ProgramMore({ code, number, canImport, canManage, canLog, canClone }: {
  code: string; number: string | number; canImport: boolean; canManage: boolean; canLog: boolean; canClone: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [dlg, setDlg] = useState<Dlg>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const c = encodeURIComponent(code);
  const exportUrl = `/api/import/export?program=${c}`;

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  useEffect(() => {
    if (!dlg) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setDlg(null); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [dlg]);

  if (!canImport && !canManage && !canLog && !canClone) return null;
  const show = (d: Dlg) => { setOpen(false); setDlg(d); };

  return (
    <div className="more-wrap" ref={wrap}>
      <button className="btn" type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>Manage ▾</button>
      {open && (
        <div className="more-menu" role="menu">
          {canImport && (<>
            <h6>Plan in Excel</h6>
            <button role="menuitem" type="button" onClick={() => show("download")}>Download Whole Programme…</button>
            <button role="menuitem" type="button" onClick={() => show("update")}>Update Plan…</button>
            <button role="menuitem" type="button" onClick={() => show("import")}>Import Plan…</button>
          </>)}
          {(canManage || canClone) && (<>
            <h6>Program</h6>
            {canManage && <Link role="menuitem" href={`/programs/${c}/setup`}>Setup</Link>}
            {canManage && <Link role="menuitem" href={`/programs/${c}/settings`}>Settings</Link>}
            {canManage && <Link role="menuitem" href={`/programs/${c}/fields`}>Custom Fields</Link>}
            {canClone && <Link role="menuitem" href={`/programs/${c}/clone`}>Clone Program</Link>}
          </>)}
          {canLog && (<>
            <h6>History</h6>
            <Link role="menuitem" href={`/programs/${c}/log`}>Project Log</Link>
          </>)}
        </div>
      )}

      {dlg && (
        <div className="rel-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setDlg(null); }}>
          <div className="rel-dlg more-dlg" role="dialog" aria-modal="true" aria-label={dlg === "download" ? "Download Whole Programme" : dlg === "update" ? "Update Plan" : "Import Plan"}>
            {dlg === "download" && (<>
              <header>Download Whole Programme · {number}</header>
              <p className="small">One .xlsx with Tasks, Streams, Modules, Milestones, Team and Custom Fields. Every row keeps its Pulse ID, so you can edit it and upload it again with Update Plan without making duplicates.</p>
              <footer>
                <button className="btn sm" type="button" onClick={() => setDlg("update")}>Upload an Edited File…</button>
                <span><a className="btn primary" href={exportUrl} download onClick={() => setTimeout(() => setDlg(null), 300)}>Download</a>{" "}
                <button className="btn" type="button" onClick={() => setDlg(null)}>Cancel</button></span>
              </footer>
            </>)}
            {dlg === "update" && (
              <form action={uploadImport}>
                <header>Update Plan · {number}</header>
                <input type="hidden" name="program" value={code} />
                <input type="hidden" name="kind" value="TASK_TEMPLATE" />
                <input type="hidden" name="from" value="update" />
                <ol className="small" style={{ margin: "0 0 8px", paddingLeft: 18 }}>
                  <li><a href={exportUrl} download>Download Whole Programme</a>, or use a file you downloaded before.</li>
                  <li>Change it in Excel. Add rows with the Pulse ID left blank.</li>
                  <li>Upload it here. Pulse checks every row and shows the changes; nothing is saved until you approve.</li>
                </ol>
                <label className="field">Plan File (.xlsx, up to 25 MB)<input type="file" name="file" accept={XLSX} required /></label>
                <footer><span /><span><SubmitButton pending="Checking the file…">Check File</SubmitButton>{" "}
                  <button className="btn" type="button" onClick={() => setDlg(null)}>Cancel</button></span></footer>
              </form>
            )}
            {dlg === "import" && (
              <form action={uploadImport}>
                <header>Import Plan · {number}</header>
                <input type="hidden" name="program" value={code} />
                <div className="more-kinds small">
                  <label><input type="radio" name="kind" value="TASK_TEMPLATE" defaultChecked /> <b>Master Template</b>: the Pulse template (<a href={`/api/import/template?program=${c}`}>download it</a>). Required columns are marked *.</label>
                  <label><input type="radio" name="kind" value="EEP_WORKBOOK" /> <b>Programme Workbook</b>: the consolidated EEP-layout plan with one sheet per module.</label>
                </div>
                <label className="field">Excel File (.xlsx, up to 25 MB)<input type="file" name="file" accept={XLSX} required /></label>
                <p className="small muted">The next screen shows what was found and any problems. Nothing is saved until you approve. <Link href={`/programs/${c}/import`}>Recent imports</Link></p>
                <footer><span /><span><SubmitButton pending="Reading the workbook…">Read File</SubmitButton>{" "}
                  <button className="btn" type="button" onClick={() => setDlg(null)}>Cancel</button></span></footer>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

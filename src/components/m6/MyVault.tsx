"use client";
// My Vault: end-to-end encrypted personal logins (auth note, "Vault").
// Key = PBKDF2-SHA256(passphrase, salt, 310k) -> AES-256-GCM, made non-extractable and kept in memory only.
// The server stores ciphertext; nobody else, Admin included, can read an entry. A forgotten passphrase cannot be
// recovered (the vault can only be reset, which deletes the entries). Revealed values hide after 10 s, the
// clipboard is cleared after 30 s, the vault locks after 5 minutes idle.
import { useCallback, useEffect, useRef, useState } from "react";
import { deleteVaultEntry, logVaultEvent, openVaultWithCode, requestVaultUnlockCode, saveVaultEntry, setupVault } from "@/server/vault/actions";

type KeyInfo = { salt: string; iterations: number; check: string; checkIv: string } | null;
type Entry = { id: string; system: string; host: string | null; folder: string | null; cipher: string; iv: string; changedAt: string; changeDue: boolean };
type Secret = { loginId: string; password: string; notes: string };

const CHECK = "orane-pulse-vault-v1";
const IDLE_MS = 5 * 60_000;
const enc = new TextEncoder(), dec = new TextDecoder();
const toB64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pass: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function encrypt(key: CryptoKey, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(text));
  return { cipher: toB64(c), iv: toB64(iv) };
}
async function decrypt(key: CryptoKey, cipher: string, iv: string) {
  return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv) as BufferSource }, key, fromB64(cipher) as BufferSource));
}

export function MyVault({ keyInfo, entries: initial, codeRequired = false, count }: { keyInfo: KeyInfo; entries: Entry[]; codeRequired?: boolean; count: number }) {
  // With the org setting "Passphrase + Emailed Code" the page sends no entries; they arrive after the code checks out.
  const [opened, setEntries] = useState<Entry[]>([]);
  const entries = codeRequired ? opened : initial;
  const [codeSent, setCodeSent] = useState("");
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Record<string, Secret>>({});
  const [editing, setEditing] = useState<{ id?: string; system: string; host: string; folder: string; s: Secret } | null>(null);
  const [filter, setFilter] = useState("");
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lock = useCallback(() => { setKey(null); setShown({}); setEditing(null); if (codeRequired) { setEntries([]); setCodeSent(""); } }, [codeRequired]);
  useEffect(() => {
    if (!key) return;
    const bump = () => { if (idle.current) clearTimeout(idle.current); idle.current = setTimeout(() => { lock(); void logVaultEvent("LOCK"); }, IDLE_MS); };
    bump();
    window.addEventListener("mousemove", bump); window.addEventListener("keydown", bump);
    return () => { window.removeEventListener("mousemove", bump); window.removeEventListener("keydown", bump); if (idle.current) clearTimeout(idle.current); };
  }, [key, lock]);

  async function create(form: FormData) {
    const p1 = String(form.get("p1")), p2 = String(form.get("p2"));
    if (p1.length < 12) return setMsg("Use at least 12 characters.");
    if (p1 !== p2) return setMsg("The two passphrases differ.");
    setBusy(true);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const k = await derive(p1, salt, 310000);
    const c = await encrypt(k, CHECK);
    await setupVault({ salt: toB64(salt), iterations: 310000, check: c.cipher, checkIv: c.iv, reset: !!keyInfo });
    setKey(k); setMsg(""); setBusy(false);
  }

  async function unlock(form: FormData) {
    if (!keyInfo) return;
    setBusy(true);
    try {
      const k = await derive(String(form.get("pass")), fromB64(keyInfo.salt), keyInfo.iterations);
      if ((await decrypt(k, keyInfo.check, keyInfo.checkIv)) !== CHECK) throw new Error();
      if (codeRequired) {
        const r = await openVaultWithCode(String(form.get("code") ?? ""));
        if (!r.ok) { setMsg(r.error); setBusy(false); return; }
        setEntries(r.entries);
      }
      setKey(k); setMsg(""); void logVaultEvent("UNLOCK");
    } catch {
      setMsg("Wrong passphrase."); void logVaultEvent("UNLOCK_FAILED");
    }
    setBusy(false);
  }

  async function reveal(e: Entry) {
    if (!key) return;
    const s = JSON.parse(await decrypt(key, e.cipher, e.iv)) as Secret;
    setShown((x) => ({ ...x, [e.id]: s }));
    void logVaultEvent("REVEAL", e.id);
    setTimeout(() => setShown((x) => { const y = { ...x }; delete y[e.id]; return y; }), 10_000);
  }

  async function copy(e: Entry) {
    if (!key) return;
    const s = JSON.parse(await decrypt(key, e.cipher, e.iv)) as Secret;
    await navigator.clipboard.writeText(s.password);
    void logVaultEvent("COPY", e.id);
    setMsg(`Password for ${e.system} copied. The clipboard clears in 30 seconds.`);
    setTimeout(async () => { try { if ((await navigator.clipboard.readText()) === s.password) await navigator.clipboard.writeText(""); } catch { await navigator.clipboard.writeText("").catch(() => {}); } setMsg(""); }, 30_000);
  }

  async function edit(e?: Entry) {
    if (!key) return;
    const s: Secret = e ? JSON.parse(await decrypt(key, e.cipher, e.iv)) : { loginId: "", password: "", notes: "" };
    setEditing({ id: e?.id, system: e?.system ?? "", host: e?.host ?? "", folder: e?.folder ?? "", s });
  }

  async function save(form: FormData) {
    if (!key || !editing) return;
    const s: Secret = { loginId: String(form.get("loginId")), password: String(form.get("password")), notes: String(form.get("notes")) };
    const c = await encrypt(key, JSON.stringify(s));
    setBusy(true);
    const saved = await saveVaultEntry({ id: editing.id, system: String(form.get("system")), host: String(form.get("host")), folder: String(form.get("folder")), ...c, secretChanged: !editing.id || s.password !== editing.s.password });
    if (codeRequired) setEntries((x) => [...x.filter((e) => e.id !== saved.id), saved]);
    setEditing(null); setBusy(false);
  }

  if (!keyInfo || (key === null && msg === "RESET")) {
    return (
      <section className="widget">
        <header>{keyInfo ? "Reset My Vault" : "Set Up My Vault"}</header>
        <p className="small">Choose a vault passphrase. It encrypts your logins on this device before they are saved. <b>Nobody can recover it</b>, not even an Admin: if you forget it, the vault must be reset and its entries are lost.</p>
        {keyInfo && <p className="warnbox">Resetting deletes every entry in your vault.</p>}
        <form action={create} className="form-row">
          <input type="password" name="p1" placeholder="Passphrase (12+ characters)" className="m6-input" autoComplete="new-password" required />
          <input type="password" name="p2" placeholder="Repeat Passphrase" className="m6-input" autoComplete="new-password" required />
          <button className="btn primary" disabled={busy}>{keyInfo ? "Reset Vault" : "Create Vault"}</button>
          {keyInfo && <button type="button" className="btn" onClick={() => setMsg("")}>Cancel</button>}
        </form>
        {msg && msg !== "RESET" && <p className="err small">{msg}</p>}
      </section>
    );
  }

  if (!key) {
    return (
      <section className="widget">
        <header>My Vault is Locked</header>
        <form action={unlock} className="form-row">
          <input type="password" name="pass" placeholder="Vault Passphrase" className="m6-input" autoComplete="current-password" required autoFocus />
          {codeRequired && (codeSent
            ? <input name="code" inputMode="numeric" maxLength={6} placeholder="6-digit code" className="m6-input" style={{ width: 120 }} required />
            : <button type="button" className="btn" onClick={async () => { const r = await requestVaultUnlockCode(); setCodeSent(r.sentTo); }}>Email Me a Code</button>)}
          <button className="btn primary" disabled={busy}>{busy ? "Unlocking…" : "Unlock"}</button>
          <button type="button" className="btn sm danger" onClick={() => setMsg("RESET")}>Forgot Passphrase?</button>
        </form>
        {msg && msg !== "RESET" && <p className="err small">{msg}</p>}
        <p className="muted small">{count} entries · end-to-end encrypted · locks after 5 minutes idle{codeRequired ? " · your Admin also requires an emailed code" : ""}{codeSent ? ` · code sent to ${codeSent}` : ""}.</p>
      </section>
    );
  }

  const list = entries.filter((e) => !filter || `${e.system} ${e.host} ${e.folder}`.toLowerCase().includes(filter.toLowerCase()));
  return (
    <section className="widget">
      <div className="m6-toolbar">
        <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} className="m6-input" />
        <span className="grow" />
        <button className="btn primary" onClick={() => edit()}>Add Login</button>
        <button className="btn" onClick={() => { lock(); void logVaultEvent("LOCK"); }}>Lock</button>
      </div>
      {msg && <p className="ok small">{msg}</p>}
      {editing && (
        <form action={save} className="m6-form widget">
          <label>System</label><input name="system" defaultValue={editing.system} required placeholder="e.g. SAP QAS, VPN, Client Email" />
          <label>Host / URL</label><input name="host" defaultValue={editing.host} />
          <label>Folder</label><input name="folder" defaultValue={editing.folder} placeholder="e.g. EEP" />
          <label>User ID</label><input name="loginId" defaultValue={editing.s.loginId} autoComplete="off" />
          <label>Password</label><input name="password" type="password" defaultValue={editing.s.password} autoComplete="new-password" />
          <label>Notes</label><textarea name="notes" defaultValue={editing.s.notes} rows={2} />
          <span /><div className="form-row"><button className="btn primary" disabled={busy}>Save Encrypted</button><button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button></div>
        </form>
      )}
      <table>
        <thead><tr><th>System</th><th>Host / URL</th><th>Folder</th><th>User ID</th><th>Password</th><th>Last Changed</th><th /></tr></thead>
        <tbody>
          {list.map((e) => {
            const s = shown[e.id];
            return (
              <tr key={e.id}>
                <td><b>{e.system}</b> {e.changeDue && <span className="loz risk">Change Due</span>}</td>
                <td className="small">{e.host}</td><td>{e.folder}</td>
                <td className="secret">{s ? s.loginId : "••••••"}</td>
                <td className="secret">{s ? s.password : "••••••••"}</td>
                <td className="small">{e.changedAt.slice(0, 10)}</td>
                <td className="form-row">
                  <button className="btn sm" onClick={() => reveal(e)}>Reveal</button>
                  <button className="btn sm" onClick={() => copy(e)}>Copy</button>
                  <button className="btn sm" onClick={() => edit(e)}>Edit</button>
                  <button className="btn sm danger" onClick={() => { if (confirm(`Delete ${e.system}?`)) { void deleteVaultEntry(e.id); setEntries((x) => x.filter((y) => y.id !== e.id)); } }}>✕</button>
                </td>
              </tr>
            );
          })}
          {!list.length && <tr><td colSpan={7} className="muted">No logins yet. Add your first one.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

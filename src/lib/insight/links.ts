// Where a record lives. Modules owned by other build threads may not have their screen yet; until their registry
// entry is ready the link falls back to the program page, so a tile never leads to a 404.
import { NAV } from "@/modules/registry";

const ready = (id: string) => NAV.some((n) => n.id === id && n.ready);

export const href = {
  program: (code: string) => `/programs/${encodeURIComponent(code)}`,
  module: (code: string, mod: string) => `/programs/${encodeURIComponent(code)}/${encodeURIComponent(mod)}`,
  task: (id: string) => `/tasks/${encodeURIComponent(id)}`,
  dependency: (code: string, id: string) => (ready("dependencies") ? `/programs/${encodeURIComponent(code)}/dependencies/${encodeURIComponent(id)}` : `/programs/${encodeURIComponent(code)}`),
  risk: (code: string, id: string) => (ready("risks") ? `/programs/${encodeURIComponent(code)}/risks/${encodeURIComponent(id)}` : `/programs/${encodeURIComponent(code)}`),
  gap: (code: string, id: string) => (ready("requirements") ? `/programs/${encodeURIComponent(code)}/requirements/${encodeURIComponent(id)}` : `/programs/${encodeURIComponent(code)}`),
  milestone: (code: string, id: string) => `/programs/${encodeURIComponent(code)}#ms-${encodeURIComponent(id)}`,
  person: (_id: string, name: string) => `/search?q=${encodeURIComponent(name)}`, // tasks, dependencies and risks naming them
  pnl: (code: string) => `/pnl/${encodeURIComponent(code)}`,
  dashboard: (tab: string, q: Record<string, string> = {}) => `/dashboards/${tab}${Object.keys(q).length ? "?" + new URLSearchParams(q) : ""}`,
};

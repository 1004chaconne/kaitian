// Windows UI Automation bridge. Reads on-screen interactive elements with a
// small PowerShell helper so the model can click a named element by its real
// screen position instead of guessing pixels from a screenshot.
//
// Everything here is best-effort: any failure returns an empty result so the
// existing screenshot-coordinate path keeps working unchanged.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const run = promisify(execFile);

const SERVICE = path.join(__dirname, "uia.ps1");
// Experimental: opt in explicitly with OPENSKY_UIA=1. Off by default so the
// existing screenshot-coordinate path and its tests stay untouched.
const enabled = () =>
  process.platform === "win32" && process.env.OPENSKY_UIA === "1";

function psArgs(mode, value) {
  return [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    SERVICE,
    "-Mode",
    mode,
    ...(value == null ? [] : ["-Name", String(value)]),
  ];
}

async function call(mode, value) {
  if (!enabled()) return null;
  try {
    const { stdout } = await run("powershell", psArgs(mode, value), {
      timeout: 8000,
      maxBuffer: 4 << 20,
      windowsHide: true,
    });
    const line = stdout
      .trim()
      .split(/\r?\n/)
      .find((l) => l.trim().startsWith("{"));
    return line ? JSON.parse(line) : null;
  } catch {
    return null;
  }
}

// Compact element table for the model. Keep names meaningful and drop noise.
async function elements() {
  const data = await call("list");
  if (!data?.ok || !Array.isArray(data.elements)) return [];
  return data.elements
    .filter(
      (e) =>
        e &&
        typeof e.name === "string" &&
        Number.isFinite(e.cx) &&
        Number.isFinite(e.cy) &&
        e.name.trim(),
    )
    .slice(0, 60)
    .map((e) => ({
      n: e.n,
      name: e.name.replace(/\s+/g, " ").trim().slice(0, 80),
      role: e.role,
      cx: e.cx,
      cy: e.cy,
    }));
}

// Resolve a target name to physical-pixel centre. Used at execution time to
// re-read the live UI (handles menus/dialogs that moved since planning).
async function locate(text) {
  if (!text || typeof text !== "string") return null;
  // Prefer an exact numbered lookup when the model echoes a table index.
  const byIndex = /^#?(\d+)$/.exec(text.trim());
  const data = await call(
    byIndex ? "get" : "find",
    byIndex ? byIndex[1] : text.trim(),
  );
  if (!data?.ok) return null;
  // "get" returns one element at the top level; "find" returns an array.
  const list = Array.isArray(data.elements)
    ? data.elements
    : Number.isFinite(data.cx)
      ? [data]
      : [];
  if (!list.length) return null;
  // For a name query, favour the closest word-boundary match over a loose
  // substring hit (e.g. "Edge" should not pick "Microsoft Edge" subtitle noise).
  const q = text.trim().toLowerCase();
  const exact = list.find(
    (e) => typeof e.name === "string" && e.name.trim().toLowerCase() === q,
  );
  const chosen = exact || list[0];
  if (!Number.isFinite(chosen.cx) || !Number.isFinite(chosen.cy)) return null;
  return { x: chosen.cx, y: chosen.cy, name: chosen.name };
}

// Format the table as a short prompt hint.
function hint(list) {
  if (!list?.length) return "";
  const rows = list.map((e) => `#${e.n} [${e.role}] ${e.name}`).join("\n");
  return (
    "UI ELEMENTS currently on screen (physical screen " +
    "coordinates). To click one of these, set action=click and put the " +
    "element's exact name in text (or its #number). The app will re-read " +
    "its live position before clicking:\n" +
    rows
  );
}

module.exports = { enabled, elements, locate, hint };

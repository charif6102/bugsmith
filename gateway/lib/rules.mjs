// Pure rules of the gateway: prices, what an upload may contain, and rate limits.
// No I/O here, so they are easy to test and to read on their own.

/** An error the website shows in the user's language: `error` is a key, `code` the HTTP status. */
export const fail = (error, code) => Object.assign(new Error(error), { code });

// ------------------------------------------------------------------ prices
export const COST_PER_ATTEMPT = { solo: 1, reflexion: 2, team: 3 };
/** Credits pay for cloud AI; the offline test models (mock/) and local Ollama models (ollama/) are free. */
export const isPaidModel = (m) => !/^(mock|ollama)\//.test(String(m));

// "Fix my code" is charged by the size of the code: the AI reads more, and works longer, on a big project.
export const SIZE_TIERS = [
  { upTo: 300, units: 1 }, { upTo: 1000, units: 2 }, { upTo: 3000, units: 3 }, { upTo: 10000, units: 5 }, { upTo: null, units: 8 },
];
/** Source files a fix is about (and priced by): Python, JavaScript and TypeScript. */
export const CODE_FILE = /\.(py|js|mjs|cjs|jsx|ts|mts|cts|tsx)$/i;
export const countLines = (text) => text.split("\n").reduce((n, l) => n + (l.trim() ? 1 : 0), 0);
/** Non-blank lines of code (Python, JavaScript, TypeScript) in uploaded files. */
export const codeLines = (files) => files.reduce((n, f) => n + (CODE_FILE.test(f.path) ? countLines(f.content) : 0), 0);
export const pyLines = codeLines; // older name, kept for callers
export const sizeUnits = (lines) => SIZE_TIERS.find((t) => t.upTo == null || lines <= t.upTo).units;
export const fixCost = (model, strategy, lines) => (isPaidModel(model) ? (strategy === "team" ? COST_PER_ATTEMPT.team : COST_PER_ATTEMPT.solo) * sizeUnits(lines) : 0);

// ------------------------------------------------------------------ uploads
export const FIX_IGNORE = new Set(["__pycache__", ".git", ".hg", ".svn", ".venv", "venv", "env", "node_modules", ".mypy_cache",
  ".pytest_cache", ".ruff_cache", ".tox", ".idea", ".vscode", "dist", "build", "fix_runs", "bugsmith_runs", ".next", ".turbo", "coverage"]);
export const FIX_LIMITS = { files: 200, bytes: 2 * 1024 * 1024, fileBytes: 500 * 1024 };

/** Checks uploaded files before anything is written. Returns clean relative paths; throws an error code the site translates. */
export function checkUpload(files) {
  if (!Array.isArray(files) || files.length === 0) throw fail("no_files", 400);
  if (files.length > FIX_LIMITS.files) throw fail("project_too_large", 400);
  const seen = new Set();
  let bytes = 0, code = 0;
  const out = files.map((f) => {
    if (!f || typeof f.path !== "string" || typeof f.content !== "string") throw fail("file_invalid", 400);
    const rel = f.path.replace(/\\/g, "/").replace(/^(\.\/)+/, "").trim();
    const parts = rel.split("/");
    if (!rel || rel.length > 200 || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || /[\0<>:"|?*]/.test(rel)
      || parts.some((x) => !x || x === "." || x === ".." || FIX_IGNORE.has(x))) throw fail("file_invalid", 400);
    if (seen.has(rel.toLowerCase())) throw fail("file_invalid", 400);
    seen.add(rel.toLowerCase());
    const size = Buffer.byteLength(f.content, "utf8");
    if (size > FIX_LIMITS.fileBytes) throw fail("file_too_large", 400);
    bytes += size;
    if (bytes > FIX_LIMITS.bytes) throw fail("project_too_large", 400);
    if (CODE_FILE.test(rel)) code += 1;
    return { path: rel, content: f.content };
  });
  if (!code) throw fail("no_code_files", 400);
  return out;
}

// ------------------------------------------------------------------ rate limits
// Fixed one-minute windows per client address, for starting fixes and for the API as a whole. Sign-in and
// sign-up have their own, stricter limit (rateLimited, below). BUGSMITH_RATE_LIMITS=off turns these off.
export const RATE_RULES = { fix: 12, api: 600 };
const hits = new Map();
export function rateLimit(key, perMinute, now = Date.now()) {
  const h = hits.get(key);
  if (!h || now >= h.reset) { hits.set(key, { count: 1, reset: now + 60_000 }); return { ok: true }; }
  h.count += 1;
  return h.count <= perMinute ? { ok: true } : { ok: false, retryAfter: Math.ceil((h.reset - now) / 1000) };
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now >= h.reset) hits.delete(k); }, 60_000).unref();

/** Sign-in, sign-up, password changes and account deletion: at most 10 a minute per address (sliding window). */
const attempts = new Map(); // ip -> timestamps of recent sign-in/sign-up attempts
export function rateLimited(ip, now = Date.now(), limit = 10, windowMs = 60_000) {
  const recent = (attempts.get(ip) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  attempts.set(ip, recent);
  if (attempts.size > 10_000) attempts.clear(); // bound memory under abuse
  return recent.length > limit;
}

/** Free credits come with every account, so new accounts are capped per address and per day
 * (BUGSMITH_SIGNUPS_PER_DAY, default 3) to stop scripts from farming them. */
const signups = new Map(); // address -> { day, count }
export function signupAllowed(ip, perDay = Number(process.env.BUGSMITH_SIGNUPS_PER_DAY || 3), now = Date.now()) {
  const day = Math.floor(now / 86_400_000);
  const s = signups.get(ip);
  return !s || s.day !== day || s.count < perDay;
}
export function recordSignup(ip, now = Date.now()) {
  const day = Math.floor(now / 86_400_000);
  const s = signups.get(ip);
  signups.set(ip, s && s.day === day ? { day, count: s.count + 1 } : { day, count: 1 });
  if (signups.size > 50_000) signups.clear(); // bound memory under abuse
}


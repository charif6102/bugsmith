// Talks to the Node.js gateway when it is running; otherwise reads the JSON baked into the static
// build (GitHub Pages). Accounts and live runs exist only when the gateway (and Spring Boot) run.
import type { Account, AdminUser, CompareResult, FixFile, FixJob, FixStats, Pricing, Overview, Plan, Run, RunDetail, UpgradeRow, User } from "./types";

export type Mode = "live" | "static";
let mode: Mode | null = null;

export const safeName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");

/** An error the UI can translate: `code` is a stable key such as "invalid_credentials". */
export class ApiError extends Error {
  constructor(public code: string, public status: number) { super(code); }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { credentials: "same-origin", ...init, headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  } catch {
    throw new ApiError("network", 0);
  }
  const text = await r.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return {}; } })() : {};
  if (!r.ok) throw new ApiError(data.error || `http_${r.status}`, r.status);
  return data as T;
}

export async function detectMode(): Promise<{ mode: Mode; analytics: boolean; auth: boolean }> {
  try {
    const h = await request<{ gateway: boolean; analytics: boolean }>("api/health");
    mode = h.gateway ? "live" : "static";
    return { mode, analytics: !!h.analytics, auth: !!h.analytics };
  } catch {
    mode = "static";
    return { mode, analytics: false, auth: false };
  }
}

export const getMode = () => mode ?? "static";

export const loadOverview = () => request<Overview>(getMode() === "live" ? "api/overview" : "data/overview.json");

export const loadRun = (config: string, task: string) =>
  request<RunDetail>(getMode() === "live"
    ? `api/run?config=${encodeURIComponent(config)}&task=${encodeURIComponent(task)}`
    : `data/runs/${safeName(config)}__${task}.json`);

export async function loadCompare(ov: Overview, a: string, b: string): Promise<CompareResult> {
  if (getMode() === "live") {
    try {
      return await request<CompareResult>(`api/analytics/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);
    } catch { /* computed in the browser below */ }
  }
  return compareLocal(ov.runs, a, b);
}

export function compareLocal(runs: Run[], a: string, b: string): CompareResult {
  const tasks = [...new Set(runs.map((r) => r.task))].sort();
  const pick = (c: string, t: string) => runs.find((r) => r.config === c && r.task === t) ?? null;
  const rows = tasks.map((task) => {
    const ra = pick(a, task), rb = pick(b, task);
    let winner: "a" | "b" | "tie" = "tie";
    if (ra && rb) {
      const sa = (ra.resolved ? 1000 : 0) + ra.hiddenPassed, sb = (rb.resolved ? 1000 : 0) + rb.hiddenPassed;
      winner = sa > sb ? "a" : sb > sa ? "b" : "tie";
    } else if (ra || rb) winner = ra ? "a" : "b";
    return { task, a: ra, b: rb, winner };
  });
  const n = (w: string) => rows.filter((r) => r.winner === w).length;
  return { a, b, rows, wins: { a: n("a"), b: n("b"), tie: n("tie") }, engine: "browser" };
}

// ---- accounts (Spring Security session cookie, HttpOnly + SameSite=Strict, set through the gateway)
export const me = () => request<{ user: User }>("api/auth/me").then((r) => r.user);
export const login = (email: string, password: string) =>
  request<{ user: User }>("api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }).then((r) => r.user);
export const register = (name: string, email: string, password: string) =>
  request<{ user: User }>("api/auth/register", { method: "POST", body: JSON.stringify({ name, email, password }) }).then((r) => r.user);
export const logout = () => request<unknown>("api/auth/logout", { method: "POST" });
export const changePassword = (current: string, next: string) =>
  request<{ ok: boolean }>("api/auth/password", { method: "POST", body: JSON.stringify({ current, next }) });
export const exportMyData = () => request<Record<string, unknown>>("api/auth/export");
export const deleteAccount = (password: string) =>
  request<{ ok: boolean }>("api/auth/delete", { method: "POST", body: JSON.stringify({ password }) });

// ---- live runs (signed-in users only)
export const startRun = (body: Record<string, unknown>) =>
  request<{ id: string; total: number; cost: number; credits?: number }>("api/runs", { method: "POST", body: JSON.stringify(body) });

// ---- plans and credits (stored in PostgreSQL by the Spring Boot service)
export const loadPlans = () => request<{ plans: Plan[]; costPerAttempt: Record<string, number> }>("api/billing/plans");
export const loadAccount = () => request<Account>("api/billing/me");
export const requestUpgrade = (plan: string) => request<{ pendingUpgrade: string }>("api/billing/upgrade", { method: "POST", body: JSON.stringify({ plan }) });
export const cancelUpgrade = () => request<unknown>("api/billing/upgrade", { method: "DELETE" });

// ---- admin
export const adminUsers = () => request<{ users: AdminUser[]; byPlan: Record<string, number> }>("api/admin/users");
export const adminUpdate = (id: number, patch: { plan?: string; addCredits?: number; role?: string; note?: string }) =>
  request<{ user: AdminUser }>(`api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
export const adminResetPassword = (id: number) =>
  request<{ temporaryPassword: string }>(`api/admin/users/${id}/reset-password`, { method: "POST", body: "{}" });
export const adminUpgrades = () => request<{ upgrades: UpgradeRow[] }>("api/admin/upgrades");
export const adminDecide = (id: number, decision: "approve" | "reject") =>
  request<{ status: string }>(`api/admin/upgrades/${id}/${decision}`, { method: "POST" });

// ---- Fix my code
export const listFixes = () => request<{ limits: { files: number; bytes: number; fileBytes: number }; fixes: FixJob[] }>("api/fix");
export const startFix = (body: { name: string; files: { path: string; content: string }[]; issue: string; model: string; strategy: string }) =>
  request<StartedFix>("api/fix", { method: "POST", body: JSON.stringify(body) });
type StartedFix = { id: string; cost: number; credits?: number; name: string; files: number; lines: number; parent: string | null; root: string };
export const continueFix = (id: string, body: { message: string; model: string; strategy: string }) =>
  request<StartedFix>(`api/fix/${id}/continue`, { method: "POST", body: JSON.stringify(body) });
export const sendFeedback = (id: string, rating: "up" | "down", note = "") =>
  request<{ ok: boolean }>(`api/fix/${id}/feedback`, { method: "POST", body: JSON.stringify({ rating, note }) });
export const fixStats = () => request<FixStats>("api/fix/stats");
export const cancelFix = (id: string) => request<{ ok: boolean }>(`api/fix/${id}/cancel`, { method: "POST" });
export const loadPricing = () => request<Pricing>("api/pricing");
export const getFix = (id: string) => request<FixJob>(`api/fix/${id}`);
export const getFixFiles = (id: string, whole = false) => request<{ files: FixFile[] }>(`api/fix/${id}/files${whole ? "?whole=1" : ""}`);

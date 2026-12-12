import * as React from "react";
import * as api from "@/lib/api";
import type { User } from "@/lib/types";

interface AuthState {
  user: User | null;
  ready: boolean;
  available: boolean; // false on the static copy or when the Spring Boot service is down
  signIn: (email: string, password: string) => Promise<User>;
  signUp: (name: string, email: string, password: string) => Promise<User>;
  signOut: () => Promise<void>;
  /** Re-reads the user (credits, plan) after something changed them. */
  refresh: () => Promise<void>;
}

const AuthCtx = React.createContext<AuthState | null>(null);

export function AuthProvider({ available, children }: { available: boolean; children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [ready, setReady] = React.useState(false);

  React.useEffect(() => {
    if (!available) { setReady(true); return; }
    api.me().then(setUser, () => setUser(null)).finally(() => setReady(true));
    // pick up credit or plan changes made elsewhere (an admin, another tab) when the user comes back
    const onFocus = () => { if (document.visibilityState === "visible") api.me().then(setUser, () => {}); };
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [available]);

  const value = React.useMemo<AuthState>(() => ({
    user, ready, available,
    signIn: async (email, password) => { const u = await api.login(email, password); setUser(u); return u; },
    signUp: async (name, email, password) => { const u = await api.register(name, email, password); setUser(u); return u; },
    signOut: async () => { try { await api.logout(); } finally { setUser(null); } },
    refresh: async () => { try { setUser(await api.me()); } catch { setUser(null); } },
  }), [user, ready, available]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  const c = React.useContext(AuthCtx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}

/** Same rules as the server: 10+ characters with letters and digits. Score 0-4 drives the meter. */
export function passwordScore(p: string): number {
  if (!p) return 0;
  let s = 0;
  if (p.length >= 10) s++;
  if (/[a-zA-Z]/.test(p) && /\d/.test(p)) s++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
  if (/[^a-zA-Z0-9]/.test(p) || p.length >= 16) s++;
  return s;
}
export const passwordOk = (p: string) => p.length >= 10 && p.length <= 128 && /[a-zA-Z]/.test(p) && /\d/.test(p);
export const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254;

import * as React from "react";
import { Check, Copy, KeyRound, Lock, Plus, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHead } from "./page-head";
import { FixStatsPanel } from "@/components/fix-stats";
import { useAuth } from "@/auth/auth";
import { useI18n, type Key } from "@/i18n";
import { adminDecide, adminResetPassword, adminUpdate, adminUpgrades, adminUsers } from "@/lib/api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorText } from "@/lib/errors";
import { usePlans } from "@/lib/plans";
import type { AdminUser, UpgradeRow } from "@/lib/types";

export function AdminPage() {
  const { t, lang, num } = useI18n();
  const auth = useAuth();
  const plans = usePlans();
  const [users, setUsers] = React.useState<AdminUser[] | null>(null);
  const [byPlan, setByPlan] = React.useState<Record<string, number>>({});
  const [upgrades, setUpgrades] = React.useState<UpgradeRow[]>([]);
  const [grant, setGrant] = React.useState<Record<number, string>>({});
  const [query, setQuery] = React.useState("");
  const [temp, setTemp] = React.useState<{ email: string; password: string } | null>(null);
  const [planFilter, setPlanFilter] = React.useState("ALL");

  const load = React.useCallback(async () => {
    try {
      const [u, g] = await Promise.all([adminUsers(), adminUpgrades()]);
      setUsers(u.users); setByPlan(u.byPlan); setUpgrades(g.upgrades);
    } catch (e) { toast.error(errorText(e, t)); }
  }, [t]);
  React.useEffect(() => { if (auth.user?.role === "ADMIN") load(); }, [auth.user, load]);

  if (auth.user?.role !== "ADMIN") return <div className="pb-16"><PageHead title={t("admin.title")} lede={t("err.forbidden")} /></div>;

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast.success(ok); await load(); auth.refresh(); } catch (e) { toast.error(errorText(e, t)); }
  };
  const when = (s: string | null) => (s ? new Date(s).toLocaleString(lang, { dateStyle: "short", timeStyle: "short" }) : "–");

  return (
    <div className="grid gap-6 pb-16">
      <PageHead title={t("admin.title")} lede={t("admin.lede")} />
      <Dialog open={!!temp} onOpenChange={(o) => { if (!o) setTemp(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("admin.tempTitle")}</DialogTitle>
            <DialogDescription>{t("admin.tempBody", { email: temp?.email ?? "" })}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-xl bg-muted px-3 py-2 font-mono text-lg tracking-wider">{temp?.password}</code>
            <Button variant="outline" onClick={() => { navigator.clipboard.writeText(temp?.password ?? "").then(() => toast.success(t("compare.copied")), () => {}); }}><Copy /> {t("compare.copy")}</Button>
          </div>
        </DialogContent>
      </Dialog>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="gap-1 py-5"><CardContent><p className="text-sm text-muted-foreground">{t("admin.users")}</p><p className="text-3xl font-semibold">{num(users?.length ?? 0)}</p></CardContent></Card>
        {(plans?.plans ?? []).map((p) => (
          <Card key={p.code} className="gap-1 py-5"><CardContent><p className="text-sm text-muted-foreground">{t(`plan.${p.code}` as Key)}</p><p className="text-3xl font-semibold">{num(byPlan[p.code] ?? 0)}</p></CardContent></Card>
        ))}
      </div>

      <FixStatsPanel />

      <Card className="gap-3">
        <CardHeader><CardTitle>{t("admin.requests")}</CardTitle><CardDescription>{t("admin.requestsLede")}</CardDescription></CardHeader>
        <CardContent>
          {upgrades.length === 0 ? <p className="text-muted-foreground">{t("admin.noRequests")}</p> : (
            <ul className="grid gap-2">
              {upgrades.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3">
                  <span><span className="font-medium">{r.userName}</span> <span className="text-sm text-muted-foreground">{r.userEmail}</span>
                    <span className="block text-sm">{t(`plan.${r.currentPlan}` as Key)} → <b>{t(`plan.${r.requestedPlan}` as Key)}</b> · {when(r.createdAt)}</span></span>
                  <span className="flex gap-2">
                    <Button size="sm" onClick={() => act(() => adminDecide(r.id, "approve"), t("admin.approved"))}><Check /> {t("admin.approve")}</Button>
                    <Button size="sm" variant="outline" onClick={() => act(() => adminDecide(r.id, "reject"), t("admin.rejected"))}><X /> {t("admin.reject")}</Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="gap-3">
        <CardHeader><CardTitle>{t("admin.accounts")}</CardTitle><CardDescription>{t("admin.accountsLede")}</CardDescription></CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("admin.search")} aria-label={t("admin.search")} className="sm:max-w-xs" />
            <Select value={planFilter} onValueChange={setPlanFilter}>
              <SelectTrigger className="w-auto min-w-40" aria-label={t("account.plan")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">{t("admin.allPlans")}</SelectItem>
                {(plans?.plans ?? []).map((p) => <SelectItem key={p.code} value={p.code}>{t(`plan.${p.code}` as Key)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {!users ? <Skeleton className="h-40" /> : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("admin.user")}</TableHead><TableHead>{t("account.plan")}</TableHead>
                  <TableHead className="text-right">{t("account.credits")}</TableHead><TableHead>{t("admin.addCredits")}</TableHead>
                  <TableHead>{t("admin.lastLogin")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.filter((u) => (planFilter === "ALL" || u.plan === planFilter)
                  && (!query.trim() || `${u.name} ${u.email}`.toLowerCase().includes(query.trim().toLowerCase()))).map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="py-3">
                      <span className="flex items-center gap-1.5 font-medium">{u.name}
                        {u.role === "ADMIN" && <ShieldCheck className="size-4 text-planner" aria-label={t("account.admin")} />}
                        {u.locked && <Lock className="size-3.5 text-wrong" aria-label={t("admin.locked")} />}</span>
                      <span className="text-xs text-muted-foreground">{u.email}</span>
                    </TableCell>
                    <TableCell className="py-3">
                      <Select value={u.plan} onValueChange={(v) => act(() => adminUpdate(u.id, { plan: v }), t("admin.saved"))}>
                        <SelectTrigger className="h-8 w-28 text-xs" aria-label={t("account.plan")}><SelectValue /></SelectTrigger>
                        <SelectContent>{(plans?.plans ?? []).map((p) => <SelectItem key={p.code} value={p.code}>{t(`plan.${p.code}` as Key)}</SelectItem>)}</SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="py-3 text-right tabular-nums">
                      <span className="font-medium">{num(u.credits)}</span>
                      <span className="block text-xs text-muted-foreground">{t("admin.spent", { n: num(u.spentThisPeriod) })}</span>
                    </TableCell>
                    <TableCell className="py-3">
                      <form className="flex gap-1.5" onSubmit={(e) => {
                        e.preventDefault();
                        const n = parseInt(grant[u.id] || "", 10);
                        if (!n) return;
                        act(() => adminUpdate(u.id, { addCredits: n }), t("admin.saved")).then(() => setGrant((g) => ({ ...g, [u.id]: "" })));
                      }}>
                        <Input type="number" inputMode="numeric" value={grant[u.id] ?? ""} onChange={(e) => setGrant((g) => ({ ...g, [u.id]: e.target.value }))}
                          className="h-8 w-20 text-sm" placeholder="+50" aria-label={t("admin.addCredits")} />
                        <Button type="submit" size="icon-sm" variant="outline" aria-label={t("admin.addCredits")}><Plus /></Button>
                      </form>
                    </TableCell>
                    <TableCell className="py-3 text-sm text-muted-foreground">
                      <div className="flex items-center gap-2">
                        <span>{when(u.lastLoginAt)}</span>
                        <Button size="icon-sm" variant="ghost" aria-label={t("admin.resetPassword")} title={t("admin.resetPassword")}
                          onClick={async () => {
                            if (!window.confirm(t("admin.resetConfirm", { email: u.email }))) return;
                            try { const r = await adminResetPassword(u.id); setTemp({ email: u.email, password: r.temporaryPassword }); load(); }
                            catch (e) { toast.error(errorText(e, t)); }
                          }}><KeyRound /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <p className="mt-3 text-xs text-muted-foreground"><Badge variant="outline">PostgreSQL</Badge> {t("admin.storage")}</p>
        </CardContent>
      </Card>
    </div>
  );
}

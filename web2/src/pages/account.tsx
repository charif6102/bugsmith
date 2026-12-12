import * as React from "react";
import { ArrowRight, Coins } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHead } from "./page-head";
import { AccountPrivacy } from "@/components/account-privacy";
import { useAuth } from "@/auth/auth";
import { useI18n, type Key } from "@/i18n";
import { loadAccount } from "@/lib/api";
import type { Account } from "@/lib/types";
import { cn } from "@/lib/utils";

export function AccountPage() {
  const { t, lang, num } = useI18n();
  const auth = useAuth();
  const [acc, setAcc] = React.useState<Account | null>(null);
  const signedIn = !!auth.user;
  // re-read the balance too, so the header badge shows changes made by an admin
  React.useEffect(() => { if (signedIn) { auth.refresh(); loadAccount().then(setAcc, () => {}); } }, [signedIn]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!auth.user) return <div className="pb-16"><PageHead title={t("account.title")} /><Button asChild><a href="#/login">{t("auth.signIn")}</a></Button></div>;
  const date = (s: string) => new Date(s).toLocaleDateString(lang, { dateStyle: "medium" });
  const dateTime = (s: string) => new Date(s).toLocaleString(lang, { dateStyle: "short", timeStyle: "short" });
  return (
    <div className="pb-16">
      <PageHead title={t("account.title")} lede={t("account.lede", { name: auth.user.name })} />
      {!acc ? <Skeleton className="h-80 rounded-3xl" /> : (
        <div className="grid gap-6">
          <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Card className="gap-4">
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Coins className="size-5" /> {t("account.credits")}</CardTitle>
                <CardDescription>{t("account.resets", { date: date(acc.user.creditsResetAt) })}</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                <p><span className="text-5xl font-semibold tracking-tight tabular-nums">{num(acc.user.credits)}</span>
                  <span className="text-muted-foreground"> / {num(acc.plan.monthlyCredits)}</span></p>
                <Progress value={Math.min(100, (100 * acc.user.credits) / Math.max(1, acc.plan.monthlyCredits))} className="h-3"
                  indicatorClassName={acc.user.credits === 0 ? "bg-wrong" : acc.user.credits < acc.plan.monthlyCredits * 0.2 ? "bg-partial" : "bg-pass"} />
                <p className="text-sm text-muted-foreground">{t("account.spent", { n: num(acc.spentThisPeriod) })}</p>
              </CardContent>
            </Card>
            <Card className="gap-4">
              <CardHeader>
                <CardTitle>{t("account.plan")}</CardTitle>
                <CardDescription>{acc.user.email}</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-semibold">{t(`plan.${acc.plan.code}` as Key)}</span>
                  {acc.user.role === "ADMIN" && <Badge variant="secondary">{t("account.admin")}</Badge>}
                </div>
                {acc.pendingUpgrade && <p className="text-sm text-muted-foreground">{t("account.pending", { plan: t(`plan.${acc.pendingUpgrade}` as Key) })}</p>}
                <Button variant="outline" className="w-fit" asChild><a href="#/pricing">{t("account.changePlan")} <ArrowRight /></a></Button>
              </CardContent>
            </Card>
          </div>
          <Card className="gap-3">
            <CardHeader><CardTitle>{t("account.history")}</CardTitle><CardDescription>{t("account.historyLede")}</CardDescription></CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t("account.when")}</TableHead><TableHead>{t("account.what")}</TableHead>
                    <TableHead className="text-right">{t("account.change")}</TableHead><TableHead className="text-right">{t("account.balance")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {acc.transactions.map((x) => (
                    <TableRow key={x.id}>
                      <TableCell className="py-3 text-muted-foreground">{dateTime(x.at)}</TableCell>
                      <TableCell className="py-3 whitespace-normal">
                        <span className="font-medium">{t(`tx.${x.kind}` as Key)}</span>
                        {x.description && ["RUN", "FIX", "ADMIN"].includes(x.kind) && <span className="block text-xs text-muted-foreground">{x.description}</span>}
                      </TableCell>
                      <TableCell className={cn("py-3 text-right font-medium tabular-nums", x.delta < 0 ? "text-wrong" : "text-pass")}>{x.delta > 0 ? "+" : ""}{num(x.delta)}</TableCell>
                      <TableCell className="py-3 text-right tabular-nums">{num(x.balanceAfter)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <AccountPrivacy />
        </div>
      )}
    </div>
  );
}

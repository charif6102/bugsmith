import * as React from "react";
import { Check, Clock, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHead } from "./page-head";
import { useAuth } from "@/auth/auth";
import { useI18n, type Key } from "@/i18n";
import { cancelUpgrade, loadAccount, requestUpgrade } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { priceText, usePlans } from "@/lib/plans";
import { usePricing } from "@/lib/pricing";
import { cn } from "@/lib/utils";

export function PricingPage() {
  const { t, lang, num } = useI18n();
  const auth = useAuth();
  const data = usePlans();
  const pricing = usePricing();
  const [pending, setPending] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const signedIn = !!auth.user;
  React.useEffect(() => { if (signedIn) { auth.refresh(); loadAccount().then((a) => setPending(a.pendingUpgrade), () => {}); } }, [signedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  async function ask(code: string) {
    setBusy(true);
    try { await requestUpgrade(code); setPending(code); toast.success(t("plans.requested")); }
    catch (e) { toast.error(errorText(e, t)); }
    finally { setBusy(false); }
  }
  async function cancel() {
    setBusy(true);
    try { await cancelUpgrade(); setPending(null); } finally { setBusy(false); }
  }

  return (
    <div className="pb-16">
      <PageHead title={t("plans.title")} lede={t("plans.lede")} />
      {!data ? <Skeleton className="h-96 rounded-3xl" /> : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            {data.plans.map((p) => {
              const current = auth.user?.plan === p.code;
              const featured = p.code === "PRO";
              return (
                <Card key={p.code} className={cn("gap-5", featured && "border-foreground/60 ring-1 ring-foreground/20")}>
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-xl">{t(`plan.${p.code}` as Key)}</CardTitle>
                      {current ? <Badge>{t("plans.current")}</Badge> : featured ? <Badge variant="secondary">{t("plans.popular")}</Badge> : null}
                    </div>
                    <CardDescription>{t(`plan.${p.code}.who` as Key)}</CardDescription>
                  </CardHeader>
                  <CardContent className="grid gap-4">
                    <p><span className="text-4xl font-semibold tracking-tight">{priceText(p.priceCents, lang)}</span> <span className="text-muted-foreground">{t("plans.perMonth")}</span></p>
                    <ul className="grid gap-2.5 text-[15px]">
                      <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-pass" /> {t("plans.credits", { n: num(p.monthlyCredits) })}</li>
                      <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-pass" /> {t("plans.fixes", { n: num(p.monthlyCredits) })}</li>
                      <li className="flex gap-2">{p.teamAllowed ? <Check className="mt-0.5 size-4 shrink-0 text-pass" /> : <X className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
                        <span className={p.teamAllowed ? "" : "text-muted-foreground"}>{t("plans.team")}</span></li>
                      <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-pass" /> {t("plans.bugs", { n: p.maxBugsPerRun })}</li>
                    </ul>
                  </CardContent>
                  <CardFooter className="mt-auto">
                    {!auth.user ? (
                      <Button className="w-full" variant={featured ? "default" : "outline"} asChild><a href="#/login?register">{t("plans.start")}</a></Button>
                    ) : current ? (
                      <Button className="w-full" variant="outline" disabled>{t("plans.current")}</Button>
                    ) : pending === p.code ? (
                      <div className="grid w-full gap-2">
                        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Clock className="size-4" /> {t("plans.pending")}</p>
                        <Button className="w-full" variant="outline" onClick={cancel} disabled={busy}>{t("plans.cancel")}</Button>
                      </div>
                    ) : (
                      <Button className="w-full" variant={featured ? "default" : "outline"} onClick={() => ask(p.code)} disabled={busy || !!pending}>
                        {t("plans.choose", { plan: t(`plan.${p.code}` as Key) })}
                      </Button>
                    )}
                  </CardFooter>
                </Card>
              );
            })}
          </div>
          <p className="mt-4 text-sm text-muted-foreground">{t("plans.paymentNote")}</p>

          <Card className="mt-10 gap-3">
            <CardHeader><CardTitle>{t("plans.sizeTitle")}</CardTitle><CardDescription>{t("plans.sizeLede")}</CardDescription></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow className="hover:bg-transparent">
                  <TableHead>{t("plans.sizeCol")}</TableHead><TableHead className="text-right">{t("plans.soloCol")}</TableHead><TableHead className="text-right">{t("plans.teamCol")}</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {pricing.sizeTiers.map((tier, i) => (
                    <TableRow key={i}>
                      <TableCell className="py-3">{tier.upTo != null ? t("plans.sizeUpTo", { n: num(tier.upTo) }) : t("plans.sizeMore", { n: num(pricing.sizeTiers[i - 1]?.upTo ?? 0) })}</TableCell>
                      <TableCell className="py-3 text-right font-medium tabular-nums">{t("plans.nCredits", { n: tier.units * pricing.perAttempt.solo })}</TableCell>
                      <TableCell className="py-3 text-right tabular-nums text-muted-foreground">{t("plans.nCredits", { n: tier.units * pricing.perAttempt.team })}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card className="mt-6 gap-3">
            <CardHeader><CardTitle>{t("plans.costTitle")}</CardTitle><CardDescription>{t("plans.costLede")}</CardDescription></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow className="hover:bg-transparent"><TableHead>{t("plans.what")}</TableHead><TableHead className="text-right">{t("plans.price")}</TableHead></TableRow></TableHeader>
                <TableBody>
                  {[["plans.costSolo", data.costPerAttempt.solo], ["plans.costTeam", data.costPerAttempt.team], ["plans.costFree", 0]].map(([k, v]) => (
                    <TableRow key={k as string}><TableCell className="py-3 whitespace-normal">{t(k as Key)}</TableCell>
                      <TableCell className="py-3 text-right font-medium tabular-nums">{t("plans.nCredits", { n: v as number })}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

import * as React from "react";
import { Activity, ThumbsDown, ThumbsUp } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useI18n, type Key } from "@/i18n";
import { fixStats } from "@/lib/api";
import type { FixStats } from "@/lib/types";

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="grid gap-0.5 rounded-2xl border p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

/** How Fix my code is doing, for the person running the site. Counts only: no code, no names. */
export function FixStatsPanel() {
  const { t, num } = useI18n();
  const [s, setS] = React.useState<FixStats | null>(null);
  React.useEffect(() => { fixStats().then(setS, () => {}); }, []);
  if (!s) return null;
  const pct = (a: number, b: number) => (b ? `${num((100 * a) / b)}%` : "–");
  const rated = s.thumbsUp + s.thumbsDown;
  const secs = (x: number | null) => (x == null ? "–" : t("stats.seconds", { n: Math.round(x) }));
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Activity className="size-5" /> {t("stats.title")}</CardTitle>
        <CardDescription>{t("stats.lede")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label={t("stats.volume")} value={num(s.total)} hint={t("stats.volumeHint", { day: s.last24h, week: s.last7d, running: s.running })} />
          <Figure label={t("stats.changed")} value={pct(s.changed, s.finished)} hint={t("stats.changedHint", { n: s.changed, of: s.finished })} />
          <Figure label={t("stats.tests")} value={pct(s.testsPassed, s.finished - s.withoutTests)} hint={t("stats.testsHint", { none: s.withoutTests })} />
          <Figure label={t("stats.speed")} value={secs(s.medianSeconds)} hint={t("stats.speedHint", { p90: secs(s.p90Seconds) })} />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="grid gap-2 rounded-2xl border p-4">
            <span className="text-sm text-muted-foreground">{t("stats.feedback")}</span>
            {rated === 0 ? <span className="text-sm">{t("stats.noFeedback")}</span> : <>
              <Progress value={(100 * s.thumbsUp) / rated} className="h-2.5" indicatorClassName="bg-pass" />
              <span className="flex gap-4 text-sm"><span className="flex items-center gap-1.5"><ThumbsUp className="size-4 text-pass" /> {num(s.thumbsUp)}</span>
                <span className="flex items-center gap-1.5"><ThumbsDown className="size-4 text-wrong" /> {num(s.thumbsDown)}</span></span>
            </>}
          </div>
          <div className="grid gap-1.5 rounded-2xl border p-4 text-sm">
            <span className="text-muted-foreground">{t("stats.more")}</span>
            <span>{t("stats.followUps", { n: s.followUps })} · {t("stats.credits", { n: s.creditsCharged })}</span>
            {Object.keys(s.stopped).length > 0 && <span>{t("stats.stopped")}: {Object.entries(s.stopped).map(([k, n]) => `${t(`stats.reason.${k}` as Key) || k} (${n})`).join(", ")}</span>}
            {s.models.length > 0 && <span className="truncate">{t("stats.models")}: {s.models.map((m) => `${m.model} (${m.n})`).join(", ")}</span>}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

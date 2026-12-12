import * as React from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { SiteHeader } from "@/components/site-header";
import { ErrorBoundary } from "@/components/error-boundary";
import { I18nProvider, useI18n } from "@/i18n";
import { AuthProvider } from "@/auth/auth";
import { HomePage } from "@/pages/home";
import type { Pick } from "@/pages/replays";

// Every page but the home page is downloaded when first opened, so the first visit stays light.
const AuthPage = React.lazy(() => import("@/auth/auth-page").then((x) => ({ default: x.AuthPage })));
const ReplaysPage = React.lazy(() => import("@/pages/replays").then((x) => ({ default: x.ReplaysPage })));
const ResultsPage = React.lazy(() => import("@/pages/results").then((x) => ({ default: x.ResultsPage })));
const ComparePage = React.lazy(() => import("@/pages/compare").then((x) => ({ default: x.ComparePage })));
const RunPage = React.lazy(() => import("@/pages/run").then((x) => ({ default: x.RunPage })));
const AboutPage = React.lazy(() => import("@/pages/about").then((x) => ({ default: x.AboutPage })));
const FixPage = React.lazy(() => import("@/pages/fix").then((x) => ({ default: x.FixPage })));
const PricingPage = React.lazy(() => import("@/pages/pricing").then((x) => ({ default: x.PricingPage })));
const AccountPage = React.lazy(() => import("@/pages/account").then((x) => ({ default: x.AccountPage })));
const AdminPage = React.lazy(() => import("@/pages/admin").then((x) => ({ default: x.AdminPage })));
import { detectMode, loadOverview } from "@/lib/api";
import { useRoute } from "@/lib/hooks";
import type { Overview } from "@/lib/types";

/** The run that shows the project's point best: a team fixing a bug the same model missed alone. */
export function featuredPick(ov: Overview): Pick | null {
  for (const r of ov.runs.filter((x) => x.strategy === "team" && x.resolved)) {
    const solo = ov.runs.find((x) => x.model === r.model && x.strategy !== "team" && x.task === r.task);
    if (solo && !solo.resolved) return { config: r.config, task: r.task };
  }
  const any = ov.runs.find((x) => x.resolved);
  return any ? { config: any.config, task: any.task } : null;
}

function Shell() {
  const { t, lang } = useI18n();
  const [route, go] = useRoute();
  const [boot, setBoot] = React.useState<{ mode: "live" | "static"; analytics: boolean; auth: boolean } | null>(null);
  const [ov, setOv] = React.useState<Overview | null>(null);
  const [pick, setPick] = React.useState<Pick | null>(null);
  const [userPicked, setUserPicked] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    (async () => {
      try {
        const m = await detectMode();
        setBoot(m);
        const o = await loadOverview();
        setOv(o);
        const f = featuredPick(o);
        const best = o.summary[0]?.config;
        const hard = o.runs.find((r) => r.config === best && r.resolved && r.difficulty === "hard" && r.task !== f?.task);
        setPick(hard ? { config: hard.config, task: hard.task } : f);
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
    })();
  }, []);

  // Spring Boot can take a minute to start: keep checking until accounts come online.
  const [waitedSince] = React.useState(() => Date.now());
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    if (!boot || boot.mode !== "live" || boot.auth) return;
    const id = setInterval(async () => {
      setNow(Date.now());
      const m = await detectMode();
      if (m.auth || m.mode !== boot.mode) setBoot(m);
    }, 3000);
    return () => clearInterval(id);
  }, [boot]);
  const authStarting = !!boot && boot.mode === "live" && !boot.auth && now - waitedSince < 120_000;

  const open = (config: string, task: string) => { setPick({ config, task }); setUserPicked(true); go("replays"); };

  const loading = <Skeleton className="mt-14 h-[600px] rounded-3xl" />;
  let page: React.ReactNode = loading;
  // Pages that do not show benchmark results open as soon as the server answers, without waiting for them.
  const mode = boot?.mode ?? "static";
  const standalone: Record<string, React.ReactNode> = {
    login: <AuthPage onDone={() => go("run")} starting={authStarting} />,
    fix: <FixPage mode={mode} starting={authStarting} />,
    pricing: <PricingPage />,
    account: <AccountPage />,
    admin: <AdminPage />,
  };
  if (error && !standalone[route]) page = <p className="py-20 text-destructive">{t("common.loadError", { error })}</p>;
  else if (boot && standalone[route]) page = standalone[route];
  else if (ov && boot) {
    page = {
      home: <HomePage ov={ov} onOpen={open} mode={boot.mode} />,
      replays: <ReplaysPage ov={ov} pick={pick} setPick={(p) => { setPick(p); setUserPicked(true); }} autoplay={userPicked} />,
      results: <ResultsPage ov={ov} onOpen={open} />,
      compare: <ComparePage ov={ov} onOpen={open} />,
      run: <RunPage ov={ov} mode={boot.mode} starting={authStarting} />,
      about: <AboutPage mode={boot.mode} analytics={boot.analytics} />,
    }[route] ?? <HomePage ov={ov} onOpen={open} mode={boot.mode} />;
  }

  return (
    <AuthProvider available={!!boot?.auth}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground">
        {t("common.skip")}
      </a>
      <SiteHeader route={route} mode={boot?.mode ?? "static"} />
      <main id="main" className="mx-auto max-w-7xl px-4 sm:px-6"><ErrorBoundary resetKey={route}><React.Suspense fallback={loading}>{page}</React.Suspense></ErrorBoundary></main>
      <footer className="mx-auto max-w-7xl border-t px-4 py-8 text-sm text-muted-foreground sm:px-6">
        <p>{t("footer.text")}</p>
        {ov?.generated && <p>{t("footer.generated", { date: new Date(ov.generated.replace(" ", "T")).toLocaleDateString(lang, { dateStyle: "long" }) })}</p>}
      </footer>
      <Toaster position="bottom-right" />
    </AuthProvider>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <I18nProvider>
        <TooltipProvider><Shell /></TooltipProvider>
      </I18nProvider>
    </ErrorBoundary>
  );
}

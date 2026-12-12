import * as React from "react";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const RELOAD_KEY = "bugsmith.reloadedFor";

/** A page file that no longer exists on the server: the site was updated while this tab was open. */
const isStaleChunk = (e: unknown) =>
  /dynamically imported module|Importing a module script failed|Failed to fetch|error loading dynamically/i.test(String((e as Error)?.message ?? e));

/**
 * Catches a page that fails to load or crashes, instead of leaving a blank screen. After an update the
 * old page files are gone: the first time that happens the page reloads itself to get the new version.
 * The messages are in English and French on purpose: translations may be what failed to load.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode; resetKey?: string }, { error: unknown }> {
  state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) { return { error }; }

  componentDidMount() {
    // the page loaded fine: a later update may reload once again
    setTimeout(() => { try { if (!this.state.error) sessionStorage.removeItem(RELOAD_KEY); } catch { /* ignore */ } }, 5000);
  }

  componentDidCatch(error: unknown) {
    if (isStaleChunk(error)) {
      try {
        if (sessionStorage.getItem(RELOAD_KEY) !== location.hash) {
          sessionStorage.setItem(RELOAD_KEY, location.hash);
          location.reload();
        }
      } catch { /* storage blocked: show the message */ }
    }
    console.error(error);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const stale = isStaleChunk(this.state.error);
    return (
      <div role="alert" className="mx-auto my-20 grid max-w-lg justify-items-center gap-4 rounded-3xl border bg-card p-8 text-center">
        <h1 className="text-xl font-semibold">{stale ? "Bugsmith was just updated" : "Something went wrong on this page"}</h1>
        <p className="text-sm text-muted-foreground">
          {stale ? "Reload to get the new version. · Rechargez pour obtenir la nouvelle version."
            : "Reload the page to try again. · Rechargez la page pour réessayer."}
        </p>
        <Button onClick={() => location.reload()}><RotateCw /> Reload · Recharger</Button>
      </div>
    );
  }
}

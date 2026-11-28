import * as React from "react";
import { Check, Globe, LogOut, Menu, Moon, Sun, UserRound, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LANGS, useI18n, type Key, type Lang } from "@/i18n";
import { useAuth } from "@/auth/auth";
import { cn } from "@/lib/utils";

export const NAV = ["home", "run", "results", "compare", "replays", "about"] as const;

function useTheme(): [boolean, () => void] {
  const [dark, setDark] = React.useState(() => document.documentElement.classList.contains("dark"));
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("bugsmith.theme", next ? "dark" : "light"); } catch { /* ignore */ }
    setDark(next);
  };
  return [dark, toggle];
}

export function SiteHeader({ route, mode }: { route: string; mode: "live" | "static" }) {
  const { t, lang, setLang } = useI18n();
  const auth = useAuth();
  const [dark, toggleTheme] = useTheme();
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => setOpen(false), [route]);

  const link = (r: string, mobile = false) => (
    <a key={r} href={`#/${r}`} aria-current={route === r ? "page" : undefined}
      className={cn("rounded-full px-3 py-1.5 text-sm transition-colors hover:text-foreground",
        route === r ? "bg-muted font-medium text-foreground" : "text-muted-foreground", mobile && "px-4 py-2.5 text-base")}>
      {t(`nav.${r}` as Key)}
    </a>
  );

  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6">
        <a href="#/home" className="mr-2 flex items-center gap-2 font-semibold tracking-tight">
          <span className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Wrench className="size-4" /></span>
          Bugsmith
        </a>
        <nav className="hidden items-center gap-0.5 lg:flex" aria-label="Main">{NAV.map((r) => link(r))}</nav>
        <div className="ml-auto flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className={cn("hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs sm:flex", mode === "live" ? "text-foreground" : "text-muted-foreground")}>
                <span className={cn("size-1.5 rounded-full", mode === "live" ? "bg-pass" : "bg-none")} />
                {mode === "live" ? t("mode.live") : t("mode.static")}
              </span>
            </TooltipTrigger>
            <TooltipContent>{mode === "live" ? t("mode.liveHint") : t("mode.staticHint")}</TooltipContent>
          </Tooltip>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" aria-label={t("nav.language")} className="gap-1.5">
                <Globe /> {LANGS.find((l) => l.code === lang)!.short}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{t("nav.language")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={lang} onValueChange={(v) => setLang(v as Lang)}>
                {LANGS.map((l) => <DropdownMenuRadioItem key={l.code} value={l.code} lang={l.code}>{l.label}</DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button variant="ghost" size="icon-sm" onClick={toggleTheme} aria-label={t("nav.theme")}>
            {dark ? <Sun /> : <Moon />}
          </Button>

          {auth.user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="gap-2 pl-1.5">
                  <span className="flex size-6 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                    {auth.user.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden max-w-28 truncate sm:inline">{auth.user.name}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="grid">
                  <span>{auth.user.name}</span>
                  <span className="truncate text-xs font-normal text-muted-foreground">{auth.user.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => { window.location.hash = "/run"; }}><Check /> {t("nav.run")}</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={async () => { await auth.signOut(); toast(t("auth.signedOut")); }}>
                  <LogOut className="text-destructive" /> {t("nav.signOut")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : auth.available ? (
            <Button size="sm" asChild><a href="#/login"><UserRound /> {t("nav.signIn")}</a></Button>
          ) : null}

          <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={t("nav.menu")}>
            {open ? <X /> : <Menu />}
          </Button>
        </div>
      </div>
      {open && <nav className="grid gap-1 border-t px-3 py-3 lg:hidden" aria-label="Main">{NAV.map((r) => link(r, true))}</nav>}
    </header>
  );
}

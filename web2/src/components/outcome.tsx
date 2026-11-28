import { CircleCheck, CircleDot, CircleMinus, CircleX, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { OUTCOME_STYLE } from "@/lib/format";
import { useI18n, type Key } from "@/i18n";
import type { Outcome } from "@/lib/types";

const ICONS = { resolved: CircleCheck, partial_fix: CircleDot, broke_existing_tests: TriangleAlert, wrong_fix: CircleX, no_change: CircleMinus, api_error: CircleMinus, none: CircleMinus };

export function OutcomeIcon({ outcome, className }: { outcome: Outcome | "none"; className?: string }) {
  const Icon = ICONS[outcome] ?? CircleMinus;
  return <Icon aria-hidden className={cn("size-4", OUTCOME_STYLE[outcome]?.text, className)} />;
}

/** A small pill: icon + word, so the meaning never depends on colour alone. */
export function OutcomeBadge({ outcome, extra, className }: { outcome: Outcome | "none"; extra?: string; className?: string }) {
  const { t } = useI18n();
  const s = OUTCOME_STYLE[outcome] ?? OUTCOME_STYLE.none;
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium", s.soft, className)}>
      <OutcomeIcon outcome={outcome} className="size-3.5" />
      <span>{t(`outcome.${outcome}` as Key)}{extra ? ` · ${extra}` : ""}</span>
    </span>
  );
}

export function Legend() {
  const { t } = useI18n();
  const items: (Outcome | "none")[] = ["resolved", "partial_fix", "broke_existing_tests", "wrong_fix", "none"];
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {items.map((o) => (
        <li key={o} className="flex items-center gap-2" title={t(`outcomeHelp.${o}` as Key)}>
          <span className={cn("size-3.5 rounded", OUTCOME_STYLE[o].bg, o === "none" && "bg-[repeating-linear-gradient(135deg,var(--muted)_0_3px,var(--border)_3px_6px)]")} />
          <span>{t(`outcome.${o}` as Key)}</span>
          <span className="hidden text-muted-foreground lg:inline">{t(`outcomeHelp.${o}` as Key)}</span>
        </li>
      ))}
    </ul>
  );
}

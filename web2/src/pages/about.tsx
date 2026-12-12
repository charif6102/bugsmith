import { CheckCircle2, CircleSlash, Lock } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHead } from "./page-head";
import { useI18n, type Key } from "@/i18n";
import { cn } from "@/lib/utils";

type NodeId = "browser" | "gateway" | "engine" | "models" | "spring" | "db" | "files";
const W = 300, H = 168;
const NODES: Record<NodeId, { x: number; y: number; port?: string; strong?: boolean }> = {
  gateway: { x: 380, y: 40, port: ":4280" },
  engine: { x: 720, y: 40 },
  models: { x: 1060, y: 40 },
  browser: { x: 40, y: 262 },
  db: { x: 40, y: 484, strong: true },
  spring: { x: 380, y: 484, port: ":4290" },
  files: { x: 720, y: 484 },
};
// [from, to, label key, path, label position]
const EDGES: { d: string; label: Key; lx: number; ly: number; dashed?: boolean; both?: boolean; anchor?: "start" | "middle" | "end" }[] = [
  { d: "M340 330 C360 330, 360 124, 380 124", label: "arch.e.browser", lx: 345, ly: 200, both: true, anchor: "end" },
  { d: "M680 124 H720", label: "arch.e.starts", lx: 700, ly: 28 },
  { d: "M1020 124 H1060", label: "arch.e.asks", lx: 1040, ly: 28 },
  { d: "M870 208 V484", label: "arch.e.writes", lx: 882, ly: 350, dashed: true, anchor: "start" },
  { d: "M530 208 V484", label: "arch.e.accounts", lx: 518, ly: 350, both: true, anchor: "end" },
  { d: "M720 568 H680", label: "arch.e.imports", lx: 700, ly: 668, dashed: true },
  { d: "M380 568 H340", label: "arch.e.stores", lx: 360, ly: 668, both: true },
  { d: "M680 170 C760 260, 760 420, 760 484", label: "arch.e.reads", lx: 735, ly: 300, dashed: true, anchor: "end" },
];

function Architecture() {
  const { t } = useI18n();
  return (
    <div className="overflow-x-auto">
      <svg viewBox="0 0 1400 700" className="h-auto w-full min-w-[960px]" role="img" aria-label={t("arch.title")}>
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="fill-foreground/60" />
          </marker>
        </defs>
        {EDGES.map((e) => (
          <g key={e.d}>
            <path d={e.d} fill="none" className="stroke-foreground/45" strokeWidth="2" strokeDasharray={e.dashed ? "6 6" : undefined}
              markerEnd="url(#arr)" markerStart={e.both ? "url(#arr)" : undefined} />
            <text x={e.lx} y={e.ly} textAnchor={e.anchor ?? "middle"} className="fill-muted-foreground text-[14px] font-medium">{t(e.label)}</text>
          </g>
        ))}
        {(Object.keys(NODES) as NodeId[]).map((id) => {
          const n = NODES[id];
          return (
            <g key={id}>
              <rect x={n.x} y={n.y} width={W} height={H} rx="24" strokeWidth="2"
                className={n.strong ? "fill-primary stroke-primary" : "fill-card stroke-foreground/25"} />
              <text x={n.x + 24} y={n.y + 40} className={cn("text-[20px] font-semibold", n.strong ? "fill-primary-foreground" : "fill-foreground")}>{t(`arch.${id}` as Key)}</text>
              {n.port && <text x={n.x + W - 24} y={n.y + 40} textAnchor="end" className="fill-muted-foreground font-mono text-[14px]">{n.port}</text>}
              {[1, 2, 3].map((i) => (
                <text key={i} x={n.x + 24} y={n.y + 52 + i * 28} className={cn("text-[15px]", n.strong ? "fill-primary-foreground/80" : "fill-muted-foreground")}>
                  {"• " + t(`arch.${id}.${i}` as Key)}
                </text>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function AboutPage({ mode, analytics }: { mode: "live" | "static"; analytics: boolean }) {
  const { t } = useI18n();
  const status = [
    { label: t("arch.browser"), on: true },
    { label: t("arch.gateway"), on: mode === "live" },
    { label: t("arch.engine"), on: mode === "live" },
    { label: t("arch.spring"), on: analytics },
    { label: t("arch.db"), on: analytics },
  ];
  const flow = [1, 2, 3, 4, 5, 6, 7].map((i) => t(`flow.${i}` as Key));
  const security = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => t(`sec.${i}` as Key));
  const stack: [Key, string, Key][] = [
    ["stack.web", "React 19, TypeScript, Vite, Tailwind CSS 4, shadcn/ui (Radix)", "stack.webWhy"],
    ["stack.gateway", "Node.js, Server-Sent Events (SSE)", "stack.gatewayWhy"],
    ["stack.engine", "Python 3, tool calling (OpenAI format)", "stack.engineWhy"],
    ["stack.service", "Java 17+, Spring Boot 3, Spring Security, Spring Data JPA", "stack.serviceWhy"],
    ["stack.db", "PostgreSQL + Flyway", "stack.dbWhy"],
  ];
  return (
    <div className="grid gap-8 pb-16">
      <PageHead title={t("about.title")} lede={t("about.lede")} />

      <Card className="gap-4">
        <CardHeader><CardTitle className="text-xl">{t("arch.title")}</CardTitle></CardHeader>
        <CardContent className="grid gap-5">
          <Architecture />
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-sm font-medium">{t("arch.now")}</span>
            {status.map((s) => (
              <span key={s.label} className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs", s.on ? "text-foreground" : "text-muted-foreground")}>
                {s.on ? <CheckCircle2 className="size-3.5 text-pass" /> : <CircleSlash className="size-3.5" />}
                {s.label} · {s.on ? t("about.running") : t("about.offline")}
              </span>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="gap-4">
          <CardHeader><CardTitle className="text-xl">{t("flow.title")}</CardTitle></CardHeader>
          <CardContent>
            <ol className="grid gap-4">
              {flow.map((f, i) => (
                <li key={i} className="grid grid-cols-[2rem_1fr] items-start gap-3">
                  <span className="flex size-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{i + 1}</span>
                  <span className="pt-1 text-[15px] leading-relaxed">{f}</span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
        <Card className="gap-4">
          <CardHeader><CardTitle className="flex items-center gap-2 text-xl"><Lock className="size-5" /> {t("sec.title")}</CardTitle></CardHeader>
          <CardContent>
            <ul className="grid gap-3">
              {security.map((s) => (
                <li key={s} className="flex gap-3 text-[15px] leading-relaxed">
                  <CheckCircle2 className="mt-1 size-4 shrink-0 text-pass" /> <span>{s}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card className="gap-4">
        <CardHeader><CardTitle className="text-xl">{t("stack.title")}</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t("stack.part")}</TableHead><TableHead>{t("stack.tech")}</TableHead><TableHead>{t("stack.why")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stack.map(([part, tech, why]) => (
                <TableRow key={part}>
                  <TableCell className="py-3 font-medium">{t(part)}</TableCell>
                  <TableCell className="py-3 whitespace-normal">{tech}</TableCell>
                  <TableCell className="py-3 whitespace-normal text-muted-foreground">{t(why)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

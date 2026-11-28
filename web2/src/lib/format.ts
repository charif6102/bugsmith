import type { Key } from "@/i18n";
import type { Outcome } from "./types";

type T = (k: Key, v?: Record<string, string | number>) => string;

/** Tailwind classes for each outcome: colour plus an icon name, so meaning never relies on colour alone. */
export const OUTCOME_STYLE: Record<Outcome | "none", { bg: string; text: string; soft: string }> = {
  resolved: { bg: "bg-pass", text: "text-pass", soft: "bg-pass/15" },
  partial_fix: { bg: "bg-partial", text: "text-partial", soft: "bg-partial/20" },
  broke_existing_tests: { bg: "bg-broke", text: "text-broke", soft: "bg-broke/15" },
  wrong_fix: { bg: "bg-wrong", text: "text-wrong", soft: "bg-wrong/15" },
  no_change: { bg: "bg-none", text: "text-muted-foreground", soft: "bg-muted" },
  api_error: { bg: "bg-none", text: "text-muted-foreground", soft: "bg-muted" },
  none: { bg: "bg-none", text: "text-muted-foreground", soft: "bg-muted" },
};

export const ROLE_STYLE: Record<string, { text: string; bg: string; border: string }> = {
  solo: { text: "text-coder", bg: "bg-coder", border: "border-coder" },
  planner: { text: "text-planner", bg: "bg-planner", border: "border-planner" },
  coder: { text: "text-coder", bg: "bg-coder", border: "border-coder" },
  reviewer: { text: "text-reviewer", bg: "bg-reviewer", border: "border-reviewer" },
  coach: { text: "text-coach", bg: "bg-coach", border: "border-coach" },
};
export const roleKey = (r: string) => (r in ROLE_STYLE ? r : "solo");

const MODEL_NAMES: [RegExp, string][] = [
  [/mistral-large-4/, "Mistral Large 4"], [/nemotron-3-ultra/, "Nemotron 3 Ultra"], [/kimi/, "Kimi"], [/glm/, "GLM"],
  [/mock\/oracle/, "Oracle"], [/mock\/noop/, "No-op"], [/mock\/flaky/, "Flaky"],
];
export const isTeam = (config: string) => /\[team/.test(config);
export const modelName = (config: string) =>
  MODEL_NAMES.find(([re]) => re.test(config))?.[1] ?? config.replace(/^nim:|^ollama\//, "").split("/").pop()!.replace(/\s*\[.*$/, "");
export const agentName = (config: string, t: T) => (isTeam(config) ? t("agent.team", { name: modelName(config) }) : modelName(config));

export const taskTitle = (id: string, t: T, fallback?: string) => {
  const k = `task.${id}` as Key;
  const s = t(k);
  return s === k ? fallback ?? id : s;
};

export function parseArgs(args: string): Record<string, any> {
  try { return JSON.parse(args); } catch { return {}; }
}

export function describeStep(tool: string | null, argsText: string, t: T): string {
  const a = parseArgs(argsText);
  const path = a.path ?? t("step.aFile");
  switch (tool) {
    case "list_files": return t("step.list_files");
    case "read_file": return a.start_line ? t("step.read_file_from", { path, line: a.start_line }) : t("step.read_file", { path });
    case "search_code": return t("step.search_code", { pattern: a.pattern ?? t("step.aPattern") });
    case "replace_in_file": return t("step.replace_in_file", { path });
    case "write_file": return t("step.write_file", { path });
    case "run_python": return t("step.run_python");
    case "run_tests": return t("step.run_tests");
    case "finish": return t("step.finish");
    case "submit_plan": return t("step.submit_plan");
    case "submit_review": return a.verdict === "approve" ? t("step.approve") : t("step.reject");
    case null: case undefined: return t("step.think");
    default: return t("step.other", { tool });
  }
}

export function stepDetail(tool: string | null, argsText: string): string {
  const a = parseArgs(argsText);
  if (tool === "run_python") return a.code ?? "";
  if (tool === "replace_in_file") return a.old != null ? `- ${String(a.old).split("\n").join("\n- ")}\n+ ${String(a.new ?? "").split("\n").join("\n+ ")}` : "";
  if (tool === "submit_plan") return a.plan ?? "";
  if (tool === "submit_review") return a.feedback ?? "";
  if (tool === "finish") return a.summary ?? "";
  if (tool === "write_file") return a.content ?? "";
  return "";
}

export const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`);
export const duration = (s: number) => (s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

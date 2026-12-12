export type Outcome = "resolved" | "partial_fix" | "wrong_fix" | "broke_existing_tests" | "no_change" | "api_error";

export interface Run {
  config: string; model: string; strategy: string; task: string; difficulty: string;
  resolved: boolean; outcome: Outcome; hiddenPassed: number; hiddenTotal: number; visiblePassed: boolean;
  selfAccepted: boolean; steps: number; seconds: number; tokens: number; cost: number; summary: string;
}

export interface Summary {
  config: string; model: string; strategy: string; resolved: number; total: number; rate: number;
  hiddenRate: number; selfCheckPrecision: number | null; avgSteps: number; avgSeconds: number; tokens: number;
  cost: number; byDifficulty: Record<string, { resolved: number; total: number }>; outcomes: Record<string, number>;
}

export interface Task { id: string; title: string; difficulty: string; skills: string[]; hiddenTests: number; issue: string; }

export interface Overview {
  generated: string | null; summary: Summary[]; runs: Run[]; tasks: Task[];
  difficulty: { task: string; difficulty: string; solveRate: number; hiddenRate: number; solvedBy: string[] }[];
}

export interface Step { attempt: number; role: string; step: number; tool: string | null; thought: string; args: string; output: string; }

export interface RunDetail {
  run: Run & { patch: string; hiddenOutput: string; attempts: any[] };
  steps: Step[];
}

export interface CompareResult {
  a: string; b: string; engine: string;
  rows: { task: string; a: Run | null; b: Run | null; winner: "a" | "b" | "tie" }[];
  wins: { a: number; b: number; tie: number };
}

export interface LiveEvent {
  i: number; type: string; job?: string; role?: string; tool?: string; args?: any; output?: string; thought?: string;
  step?: number; verdict?: string; feedback?: string; text?: string; error?: string; row?: any; attempt?: number;
}

export interface User {
  id: number; name: string; email: string; createdAt: string;
  role: "USER" | "ADMIN"; plan: string; credits: number; creditsResetAt: string;
}
export interface Plan { code: string; name: string; monthlyCredits: number; priceCents: number; teamAllowed: boolean; maxBugsPerRun: number }
export interface CreditTx { id: number; delta: number; balanceAfter: number; kind: string; description: string | null; at: string }
export interface Account { user: User; plan: Plan; spentThisPeriod: number; transactions: CreditTx[]; pendingUpgrade: string | null }
export interface AdminUser {
  id: number; name: string; email: string; role: "USER" | "ADMIN"; plan: string; credits: number; creditsResetAt: string;
  createdAt: string; lastLoginAt: string | null; locked: boolean; spentThisPeriod: number;
}
export interface UpgradeRow { id: number; userId: number; userName: string; userEmail: string; currentPlan: string; requestedPlan: string; createdAt: string }
export interface FixResult { accepted: boolean; attempts: number; steps: number; cost: number; summary: string; error: string; files: string[]; patch: string; has_tests?: boolean; tests_pass?: boolean; finished?: boolean; seconds?: number }
export interface FixJob {
  id: string; status: "running" | "finished" | "failed"; name: string; fileCount: number; lines?: number; issue: string; model: string; strategy: string;
  startedAt: number; result: FixResult | null; charged: number; parent: string | null; root: string;
  feedback: { rating: "up" | "down"; note: string; at: number } | null; error?: string | null;
}
export interface SizeTier { upTo: number | null; units: number }
export interface Pricing { perAttempt: { solo: number; team: number }; sizeTiers: SizeTier[] }
export interface FixFile { path: string; before: string | null; after: string | null }

export interface FixStats {
  total: number; last24h: number; last7d: number; running: number; followUps: number; finished: number; changed: number;
  testsPassed: number; withoutTests: number; stopped: Record<string, number>; medianSeconds: number | null; p90Seconds: number | null;
  creditsCharged: number; thumbsUp: number; thumbsDown: number; models: { model: string; n: number }[];
}

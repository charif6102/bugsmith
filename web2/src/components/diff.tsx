import { cn } from "@/lib/utils";

export function Diff({ patch, className }: { patch: string; className?: string }) {
  return (
    <pre className={cn("max-h-96 overflow-auto rounded-2xl bg-muted p-4 font-mono text-xs leading-relaxed", className)}>
      {patch.split("\n").map((line, i) => {
        const cls = line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") ? "text-muted-foreground font-semibold"
          : line.startsWith("@@") ? "text-planner"
          : line.startsWith("+") ? "bg-pass/15 text-foreground"
          : line.startsWith("-") ? "bg-wrong/12 text-foreground" : "text-muted-foreground";
        return <span key={i} className={cn("block px-1", cls)}>{line || " "}</span>;
      })}
    </pre>
  );
}

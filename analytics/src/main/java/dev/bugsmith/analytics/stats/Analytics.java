package dev.bugsmith.analytics.stats;

import java.util.*;
import java.util.function.ToDoubleFunction;
import java.util.stream.Collectors;

/**
 * Benchmark metrics. Plain Java with no framework types, so it is easy to test and to keep
 * identical to gateway/lib/data.mjs (summarize, compare, taskDifficulty).
 */
public final class Analytics {
    private Analytics() {
    }

    public record Bucket(int resolved, int total) {
    }

    public record Leader(String config, String model, String strategy, int resolved, int total, double rate,
                         double hiddenRate, Double selfCheckPrecision, double avgSteps, long avgSeconds, long tokens,
                         double cost, Map<String, Bucket> byDifficulty, Map<String, Integer> outcomes) {
    }

    public record CompareRow(String task, RunView a, RunView b, String winner) {
    }

    public record Comparison(String a, String b, List<CompareRow> rows, Map<String, Integer> wins) {
    }

    public record TaskStat(String task, String difficulty, int attempts, List<String> solvedBy, double solveRate,
                           double hiddenRate) {
    }

    /** Rounds to one decimal, half up, like Math.round(x * 10) / 10 in JavaScript. */
    static double r1(double x) {
        return Math.round(x * 10) / 10.0;
    }

    static double pct(long part, long whole) {
        return whole == 0 ? 0 : r1(100.0 * part / whole);
    }

    public static List<Leader> leaderboard(List<RunView> runs) {
        Map<String, List<RunView>> byConfig = runs.stream()
                .collect(Collectors.groupingBy(RunView::config, LinkedHashMap::new, Collectors.toList()));
        List<Leader> out = new ArrayList<>();
        byConfig.forEach((config, rs) -> {
            long solved = rs.stream().filter(RunView::resolved).count();
            List<RunView> accepted = rs.stream().filter(RunView::selfAccepted).toList();
            long hp = rs.stream().mapToLong(RunView::hiddenPassed).sum();
            long ht = Math.max(1, rs.stream().mapToLong(RunView::hiddenTotal).sum());
            Map<String, Bucket> byDiff = new LinkedHashMap<>();
            for (String d : List.of("medium", "hard")) {
                List<RunView> x = rs.stream().filter(r -> d.equals(r.difficulty())).toList();
                if (!x.isEmpty()) byDiff.put(d, new Bucket((int) x.stream().filter(RunView::resolved).count(), x.size()));
            }
            Map<String, Integer> outcomes = new LinkedHashMap<>();
            rs.forEach(r -> outcomes.merge(r.outcome(), 1, Integer::sum));
            Double precision = accepted.isEmpty() ? null
                    : pct(accepted.stream().filter(RunView::resolved).count(), accepted.size());
            out.add(new Leader(config, rs.get(0).model(), rs.get(0).strategy(), (int) solved, rs.size(),
                    pct(solved, rs.size()), pct(hp, ht), precision,
                    r1(avg(rs, RunView::steps)), Math.round(avg(rs, RunView::seconds)),
                    rs.stream().mapToLong(RunView::tokens).sum(),
                    Math.round(rs.stream().mapToDouble(RunView::cost).sum() * 10000) / 10000.0,
                    byDiff, outcomes));
        });
        out.sort(Comparator.comparingDouble(Leader::rate).reversed()
                .thenComparing(Comparator.comparingDouble(Leader::hiddenRate).reversed())
                .thenComparingDouble(Leader::avgSteps));
        return out;
    }

    public static Comparison compare(List<RunView> runs, String a, String b) {
        List<String> tasks = runs.stream().map(RunView::task).distinct().sorted().toList();
        List<CompareRow> rows = new ArrayList<>();
        for (String t : tasks) {
            RunView ra = find(runs, a, t), rb = find(runs, b, t);
            String winner = "tie";
            if (ra != null && rb != null) {
                int sa = score(ra), sb = score(rb);
                winner = sa > sb ? "a" : sb > sa ? "b" : "tie";
            } else if (ra != null || rb != null) {
                winner = ra != null ? "a" : "b";
            }
            rows.add(new CompareRow(t, ra, rb, winner));
        }
        Map<String, Integer> wins = new LinkedHashMap<>();
        for (String w : List.of("a", "b", "tie")) wins.put(w, (int) rows.stream().filter(r -> r.winner().equals(w)).count());
        return new Comparison(a, b, rows, wins);
    }

    public static List<TaskStat> tasks(List<RunView> runs) {
        Map<String, List<RunView>> byTask = runs.stream()
                .collect(Collectors.groupingBy(RunView::task, LinkedHashMap::new, Collectors.toList()));
        List<TaskStat> out = new ArrayList<>();
        byTask.forEach((task, rs) -> {
            List<String> solvedBy = rs.stream().filter(RunView::resolved).map(RunView::config).toList();
            long hp = rs.stream().mapToLong(RunView::hiddenPassed).sum();
            long ht = Math.max(1, rs.stream().mapToLong(RunView::hiddenTotal).sum());
            out.add(new TaskStat(task, rs.get(0).difficulty(), rs.size(), solvedBy, pct(solvedBy.size(), rs.size()), pct(hp, ht)));
        });
        out.sort(Comparator.comparingDouble(TaskStat::solveRate).thenComparingDouble(TaskStat::hiddenRate));
        return out;
    }

    private static int score(RunView r) {
        return (r.resolved() ? 1000 : 0) + r.hiddenPassed();
    }

    private static RunView find(List<RunView> runs, String config, String task) {
        return runs.stream().filter(r -> r.config().equals(config) && r.task().equals(task)).findFirst().orElse(null);
    }

    private static double avg(List<RunView> rs, ToDoubleFunction<RunView> f) {
        return rs.stream().mapToDouble(f).average().orElse(0);
    }
}

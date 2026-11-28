package dev.bugsmith.analytics.stats;

/** One graded run, in the same camelCase shape the Node gateway sends to the browser. */
public record RunView(
        String config, String model, String strategy, String task, String difficulty,
        boolean resolved, String outcome, int hiddenPassed, int hiddenTotal,
        boolean visiblePassed, boolean selfAccepted, int steps, double seconds,
        long tokens, double cost, String summary) {
}

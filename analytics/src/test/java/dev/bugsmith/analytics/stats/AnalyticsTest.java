package dev.bugsmith.analytics.stats;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.junit.jupiter.api.Test;

class AnalyticsTest {
    static RunView run(String config, String task, boolean resolved, int passed, int total, boolean accepted, int steps) {
        return new RunView(config, config, config.contains("team") ? "team" : "solo", task, "hard", resolved,
                resolved ? "resolved" : "partial", passed, total, true, accepted, steps, 60, 1000, 0, "");
    }

    final List<RunView> runs = List.of(
            run("A", "t1", true, 5, 5, true, 10), run("A", "t2", false, 3, 5, true, 12),
            run("B", "t1", true, 5, 5, true, 30), run("B", "t2", true, 5, 5, false, 30));

    @Test
    void leaderboardRanksByResolveRateThenHiddenTests() {
        var board = Analytics.leaderboard(runs);
        assertEquals("B", board.get(0).config());
        assertEquals(100.0, board.get(0).rate());
        assertEquals(50.0, board.get(1).rate());
        assertEquals(80.0, board.get(1).hiddenRate());
        assertEquals(50.0, board.get(1).selfCheckPrecision()); // said done twice, right once
        assertEquals(11.0, board.get(1).avgSteps());
    }

    @Test
    void compareCountsWinsPerTask() {
        var c = Analytics.compare(runs, "A", "B");
        assertEquals("tie", c.rows().get(0).winner());
        assertEquals("b", c.rows().get(1).winner());
        assertEquals(1, c.wins().get("b"));
        assertEquals(1, c.wins().get("tie"));
    }

    @Test
    void tasksSortHardestFirst() {
        var t = Analytics.tasks(runs);
        assertEquals("t2", t.get(0).task());
        assertEquals(50.0, t.get(0).solveRate());
        assertEquals(List.of("B"), t.get(0).solvedBy());
    }

    @Test
    void precisionIsNullWhenTheAgentNeverClaimedSuccess() {
        var board = Analytics.leaderboard(List.of(run("C", "t1", false, 0, 5, false, 3)));
        assertNull(board.get(0).selfCheckPrecision());
    }
}

package dev.bugsmith.analytics.web;

import dev.bugsmith.analytics.run.AgentRun;
import dev.bugsmith.analytics.run.AgentRunRepository;
import dev.bugsmith.analytics.run.ResultsLoader;
import dev.bugsmith.analytics.stats.Analytics;
import dev.bugsmith.analytics.stats.RunView;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** JSON API used by the Node gateway. Response shapes match gateway/lib/data.mjs. */
@RestController
@RequestMapping("/api/analytics")
public class AnalyticsController {
    private final AgentRunRepository repo;
    private final ResultsLoader loader;
    private final String defaultSource;

    public AnalyticsController(AgentRunRepository repo, ResultsLoader loader,
                               @Value("${bugsmith.default-source}") String defaultSource) {
        this.repo = repo;
        this.loader = loader;
        this.defaultSource = defaultSource;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "runs", repo.count(), "sources", repo.findSources());
    }

    @GetMapping("/leaderboard")
    public Map<String, Object> leaderboard(@RequestParam(required = false) String source) {
        return Map.of("rows", Analytics.leaderboard(runs(source)));
    }

    @GetMapping("/compare")
    public Analytics.Comparison compare(@RequestParam(required = false) String source,
                                        @RequestParam String a, @RequestParam String b) {
        return Analytics.compare(runs(source), a, b);
    }

    @GetMapping("/tasks")
    public Map<String, Object> tasks(@RequestParam(required = false) String source) {
        return Map.of("rows", Analytics.tasks(runs(source)));
    }

    @PostMapping("/ingest")
    public Map<String, Object> ingest() {
        return Map.of("loaded", loader.ingestAll());
    }

    private List<RunView> runs(String source) {
        String s = source == null || source.isBlank() ? defaultSource : source;
        if (!s.matches("[A-Za-z0-9._-]{1,80}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "bad source");
        List<RunView> runs = repo.findBySourceOrderByIdAsc(s).stream().map(AgentRun::toView).toList();
        if (runs.isEmpty())
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "no results for source " + s);
        return runs;
    }
}

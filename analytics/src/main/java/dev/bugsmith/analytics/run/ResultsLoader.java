package dev.bugsmith.analytics.run;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.bugsmith.analytics.stats.RunView;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Loads every results/&lt;source&gt;/results.json into the database: once at startup, and again whenever
 * the gateway finishes a run and calls POST /api/analytics/ingest. Each source is replaced as a whole,
 * so loading is idempotent. Runs that failed for infrastructure reasons (outcome api_error) are skipped,
 * the same rule the Python benchmark and the Node gateway use.
 */
@Service
public class ResultsLoader {
    private static final Logger log = LoggerFactory.getLogger(ResultsLoader.class);

    private final AgentRunRepository repo;
    private final ObjectMapper json;
    private final Path resultsDir;

    public ResultsLoader(AgentRunRepository repo, ObjectMapper json, @Value("${bugsmith.results-dir}") String resultsDir) {
        this.repo = repo;
        this.json = json;
        this.resultsDir = Paths.get(resultsDir).toAbsolutePath().normalize();
    }

    @Transactional
    public Map<String, Integer> ingestAll() {
        Map<String, Integer> counts = new TreeMap<>();
        if (!Files.isDirectory(resultsDir)) {
            log.warn("Results folder {} does not exist yet", resultsDir);
            return counts;
        }
        try (Stream<Path> dirs = Files.list(resultsDir)) {
            for (Path dir : dirs.filter(d -> Files.isRegularFile(d.resolve("results.json"))).sorted().toList()) {
                String source = dir.getFileName().toString();
                try {
                    List<RunView> runs = parse(dir.resolve("results.json"));
                    repo.deleteBySource(source);
                    repo.saveAll(runs.stream().map(v -> new AgentRun(source, v)).toList());
                    counts.put(source, runs.size());
                } catch (IOException e) {
                    log.warn("Skipping {}: {}", dir, e.getMessage());
                }
            }
        } catch (IOException e) {
            throw new IllegalStateException("Cannot list " + resultsDir, e);
        }
        log.info("Loaded results from {}: {}", resultsDir, counts);
        return counts;
    }

    List<RunView> parse(Path file) throws IOException {
        JsonNode root = json.readTree(file.toFile());
        List<RunView> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (JsonNode r : root.path("runs")) {
            if ("api_error".equals(r.path("outcome").asText())) continue;
            if (!seen.add(r.path("config").asText() + "\u0000" + r.path("task").asText())) continue;
            out.add(toView(r));
        }
        return out;
    }

    static RunView toView(JsonNode r) {
        String summary = r.path("summary").isMissingNode() || r.path("summary").isNull() ? "" : r.path("summary").asText();
        if (summary.length() > 600) summary = summary.substring(0, 600) + " … [" + (summary.length() - 600) + " more chars]";
        String strategy = r.path("strategy").asText("");
        return new RunView(
                r.path("config").asText(), r.path("model").asText(), strategy.isEmpty() ? "solo" : strategy,
                r.path("task").asText(), r.path("difficulty").asText(null),
                r.path("resolved").asBoolean(), r.path("outcome").asText(null),
                r.path("hidden_tests_passed").asInt(0), r.path("hidden_tests_total").asInt(0),
                r.path("visible_passed").asBoolean(), r.path("self_accepted").asBoolean(),
                r.path("steps").asInt(0), r.path("seconds").asDouble(0),
                r.path("prompt_tokens").asLong(0) + r.path("completion_tokens").asLong(0),
                r.path("cost").asDouble(0), summary);
    }
}

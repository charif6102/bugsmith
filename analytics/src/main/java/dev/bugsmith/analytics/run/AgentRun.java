package dev.bugsmith.analytics.run;

import dev.bugsmith.analytics.stats.RunView;
import jakarta.persistence.*;

/** One graded benchmark run, stored in H2. A run is identified by (source, config, task). */
@Entity
@Table(name = "agent_run",
        uniqueConstraints = @UniqueConstraint(columnNames = {"source", "config", "task"}),
        indexes = @Index(name = "idx_run_source", columnList = "source"))
public class AgentRun {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 80)
    private String source;
    @Column(nullable = false, length = 200)
    private String config;
    @Column(nullable = false, length = 200)
    private String model;
    @Column(nullable = false, length = 20)
    private String strategy;
    @Column(nullable = false, length = 80)
    private String task;
    @Column(length = 20)
    private String difficulty;
    private boolean resolved;
    @Column(length = 30)
    private String outcome;
    private int hiddenPassed;
    private int hiddenTotal;
    private boolean visiblePassed;
    private boolean selfAccepted;
    private int steps;
    private double seconds;
    private long tokens;
    private double cost;
    @Column(length = 700)
    private String summary;

    protected AgentRun() {
    }

    public AgentRun(String source, RunView v) {
        this.source = source;
        this.config = v.config();
        this.model = v.model();
        this.strategy = v.strategy();
        this.task = v.task();
        this.difficulty = v.difficulty();
        this.resolved = v.resolved();
        this.outcome = v.outcome();
        this.hiddenPassed = v.hiddenPassed();
        this.hiddenTotal = v.hiddenTotal();
        this.visiblePassed = v.visiblePassed();
        this.selfAccepted = v.selfAccepted();
        this.steps = v.steps();
        this.seconds = v.seconds();
        this.tokens = v.tokens();
        this.cost = v.cost();
        this.summary = v.summary();
    }

    public RunView toView() {
        return new RunView(config, model, strategy, task, difficulty, resolved, outcome, hiddenPassed, hiddenTotal,
                visiblePassed, selfAccepted, steps, seconds, tokens, cost, summary);
    }

    public Long getId() {
        return id;
    }

    public String getSource() {
        return source;
    }
}

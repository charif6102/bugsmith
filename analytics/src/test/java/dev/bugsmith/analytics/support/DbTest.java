package dev.bugsmith.analytics.support;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;

/** Base for database tests: empties the tables (plans stay) and resets the test clock before each test. */
public abstract class DbTest {
    @Autowired protected JdbcTemplate jdbc;
    @Autowired protected MutableClock clock;

    @BeforeEach
    void cleanDatabase() {
        jdbc.execute("truncate table credit_transaction, upgrade_request, app_user restart identity cascade");
        clock.set(Instant.parse("2026-12-01T10:00:00Z"));
    }

    /** A clock tests can move forward, to check the 30-day credit refill. */
    public static class MutableClock extends Clock {
        private volatile Instant now = Instant.parse("2026-12-01T10:00:00Z");
        public void set(Instant i) { now = i; }
        public void advance(Duration d) { now = now.plus(d); }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    @TestConfiguration
    public static class ClockConfig {
        @Bean @Primary
        MutableClock testClock() { return new MutableClock(); }
    }
}

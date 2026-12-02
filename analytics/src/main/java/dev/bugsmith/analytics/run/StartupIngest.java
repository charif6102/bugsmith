package dev.bugsmith.analytics.run;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

/**
 * Loads the results once the application has started. This lives in its own bean so the call goes
 * through Spring's proxy: a @Transactional method called on "this" would run without a transaction.
 * It runs in the background so sign-in is available while the rankings load.
 */
@Component
public class StartupIngest implements ApplicationRunner {
    private final ResultsLoader loader;

    public StartupIngest(ResultsLoader loader) {
        this.loader = loader;
    }

    @Override
    public void run(ApplicationArguments args) {
        Thread t = new Thread(loader::ingestAll, "results-ingest");
        t.setDaemon(true);
        t.start();
    }
}

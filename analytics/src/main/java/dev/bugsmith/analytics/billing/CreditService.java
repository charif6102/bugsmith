package dev.bugsmith.analytics.billing;

import dev.bugsmith.analytics.auth.AppUser;
import dev.bugsmith.analytics.auth.AppUserRepository;
import dev.bugsmith.analytics.auth.AuthException;
import dev.bugsmith.analytics.billing.CreditTransaction.Kind;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Credits: each plan grants a number of credits every 30 days (unused credits do not roll over).
 * Every change goes through a locked user row and is written to the ledger.
 */
@Service
public class CreditService {
    public static final Duration PERIOD = Duration.ofDays(30);
    public static final int MAX_CHARGE = 500;

    private final AppUserRepository users;
    private final PlanRepository plans;
    private final CreditTransactionRepository ledger;
    private final Clock clock;

    public CreditService(AppUserRepository users, PlanRepository plans, CreditTransactionRepository ledger, Clock clock) {
        this.users = users;
        this.plans = plans;
        this.ledger = ledger;
        this.clock = clock;
    }

    public Plan plan(String code) {
        return plans.findById(code).orElseThrow(() -> new AuthException("unknown_plan", 400));
    }

    private AppUser lock(Long userId) {
        return users.lockById(userId).orElseThrow(() -> new AuthException("unauthorized", 401));
    }

    private void record(AppUser u, int delta, Kind kind, String description, String reference) {
        ledger.save(new CreditTransaction(u.getId(), delta, u.getCreditsRemaining(), kind, description, reference, clock.instant()));
    }

    /** Refills the balance when the 30-day period is over. Call with a locked user. */
    private void refreshIfDue(AppUser u) {
        Instant now = clock.instant();
        if (now.isBefore(u.getCreditsResetAt())) return;
        int before = u.getCreditsRemaining();
        u.setCreditsRemaining(plan(u.getPlanCode()).getMonthlyCredits());
        u.setCreditsResetAt(now.plus(PERIOD));
        record(u, u.getCreditsRemaining() - before, Kind.MONTHLY_RESET, "New 30-day period", null);
    }

    @Transactional
    public AppUser grantSignupCredits(Long userId) {
        AppUser u = lock(userId);
        u.setCreditsRemaining(plan(u.getPlanCode()).getMonthlyCredits());
        u.setCreditsResetAt(clock.instant().plus(PERIOD));
        record(u, u.getCreditsRemaining(), Kind.SIGNUP, "Welcome credits", null);
        return u;
    }

    /** The user with an up-to-date balance (applies a due monthly refill). */
    @Transactional
    public AppUser current(Long userId) {
        AppUser u = lock(userId);
        refreshIfDue(u);
        return u;
    }

    /**
     * Takes {@code cost} credits for a run or a fix, after checking the plan allows it.
     * Errors: plan_required (403), too_many_bugs (403), insufficient_credits (402).
     */
    @Transactional
    public AppUser charge(Long userId, int cost, Kind kind, String description, String reference, boolean team, int bugs) {
        if (cost < 0 || cost > MAX_CHARGE || (kind != Kind.RUN && kind != Kind.FIX)) throw new AuthException("invalid_charge", 400);
        AppUser u = lock(userId);
        refreshIfDue(u);
        Plan plan = plan(u.getPlanCode());
        if (team && !plan.isTeamAllowed()) throw new AuthException("plan_required", 403);
        if (bugs > plan.getMaxBugsPerRun()) throw new AuthException("too_many_bugs", 403);
        if (cost == 0) return u;
        if (u.getCreditsRemaining() < cost) throw new AuthException("insufficient_credits", 402);
        u.setCreditsRemaining(u.getCreditsRemaining() - cost);
        record(u, -cost, kind, description, reference);
        return u;
    }

    /** Gives back up to {@code amount} credits of an earlier charge (attempts that never ran). */
    @Transactional
    public int refund(String reference, int amount) {
        if (reference == null || reference.isBlank() || amount <= 0) return 0;
        var txs = ledger.findByReference(reference);
        var charge = txs.stream().filter(t -> t.getKind() == Kind.RUN || t.getKind() == Kind.FIX).findFirst().orElse(null);
        if (charge == null) return 0;
        int refunded = txs.stream().filter(t -> t.getKind() == Kind.REFUND).mapToInt(CreditTransaction::getDelta).sum();
        int give = Math.min(amount, -charge.getDelta() - refunded);
        if (give <= 0) return 0;
        AppUser u = lock(charge.getUserId());
        u.setCreditsRemaining(u.getCreditsRemaining() + give);
        record(u, give, Kind.REFUND, "Refund for attempts that could not run", reference);
        return give;
    }

    /** Admin: add (or remove) credits. The balance never goes below zero. */
    @Transactional
    public AppUser adjust(Long userId, int delta, String note) {
        AppUser u = lock(userId);
        int next = Math.max(0, u.getCreditsRemaining() + delta);
        int real = next - u.getCreditsRemaining();
        if (real == 0) return u;
        u.setCreditsRemaining(next);
        record(u, real, Kind.ADMIN, note == null || note.isBlank() ? "Adjusted by an admin" : note, null);
        return u;
    }

    /** Moves the user to a plan; the balance becomes at least the new plan's monthly credits. */
    @Transactional
    public AppUser changePlan(Long userId, String planCode) {
        Plan plan = plan(planCode);
        AppUser u = lock(userId);
        int before = u.getCreditsRemaining();
        u.setPlanCode(plan.getCode());
        u.setCreditsRemaining(Math.max(before, plan.getMonthlyCredits()));
        u.setCreditsResetAt(clock.instant().plus(PERIOD));
        record(u, u.getCreditsRemaining() - before, Kind.PLAN_CHANGE, "Moved to the " + plan.getName() + " plan", null);
        return u;
    }
}

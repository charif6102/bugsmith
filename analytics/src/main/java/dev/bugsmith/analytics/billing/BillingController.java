package dev.bugsmith.analytics.billing;

import dev.bugsmith.analytics.auth.AppUser;
import dev.bugsmith.analytics.auth.AppUserRepository;
import dev.bugsmith.analytics.auth.AuthController.UserView;
import dev.bugsmith.analytics.auth.AuthException;
import dev.bugsmith.analytics.billing.CreditTransaction.Kind;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Plans, the signed-in user's balance and history, upgrade requests, and the gateway's charge/refund calls. */
@RestController
@RequestMapping("/api")
public class BillingController {
    /** Credits per attempt. Free test models (mock/...) cost nothing; the gateway applies that rule. */
    public static final Map<String, Integer> COST_PER_ATTEMPT = Map.of("solo", 1, "reflexion", 2, "team", 3);

    public record PlanView(String code, String name, int monthlyCredits, int priceCents, boolean teamAllowed, int maxBugsPerRun) {
        static PlanView of(Plan p) {
            return new PlanView(p.getCode(), p.getName(), p.getMonthlyCredits(), p.getPriceCents(), p.isTeamAllowed(), p.getMaxBugsPerRun());
        }
    }

    public record TxView(Long id, int delta, int balanceAfter, String kind, String description, Instant at) {
        static TxView of(CreditTransaction t) {
            return new TxView(t.getId(), t.getDelta(), t.getBalanceAfter(), t.getKind().name(), t.getDescription(), t.getCreatedAt());
        }
    }

    public record ChargeRequest(Integer cost, String kind, String description, String reference, Boolean team, Integer bugs) {
    }

    public record RefundRequest(String reference, Integer amount) {
    }

    public record UpgradeBody(String plan) {
    }

    private final PlanRepository plans;
    private final AppUserRepository users;
    private final CreditService credits;
    private final CreditTransactionRepository ledger;
    private final UpgradeRequestRepository upgrades;
    private final Clock clock;
    private final byte[] internalToken;

    public BillingController(PlanRepository plans, AppUserRepository users, CreditService credits, CreditTransactionRepository ledger,
                             UpgradeRequestRepository upgrades, Clock clock, @Value("${bugsmith.internal-token:}") String internalToken) {
        this.plans = plans;
        this.users = users;
        this.credits = credits;
        this.ledger = ledger;
        this.upgrades = upgrades;
        this.clock = clock;
        this.internalToken = internalToken.getBytes(StandardCharsets.UTF_8);
    }

    private AppUser me(Authentication auth) {
        if (auth == null) throw new AuthException("unauthorized", 401);
        return users.findByEmail(auth.getName()).orElseThrow(() -> new AuthException("unauthorized", 401));
    }

    @GetMapping("/billing/plans")
    public Map<String, Object> plans() {
        return Map.of("plans", plans.findAllByOrderBySortOrderAsc().stream().map(PlanView::of).toList(), "costPerAttempt", COST_PER_ATTEMPT);
    }

    @GetMapping("/billing/me")
    public Map<String, Object> account(Authentication auth) {
        AppUser u = credits.current(me(auth).getId());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user", UserView.of(u));
        out.put("plan", PlanView.of(credits.plan(u.getPlanCode())));
        out.put("spentThisPeriod", ledger.spentSince(u.getId(), u.getCreditsResetAt().minus(CreditService.PERIOD)));
        out.put("transactions", ledger.findTop20ByUserIdOrderByCreatedAtDescIdDesc(u.getId()).stream().map(TxView::of).toList());
        out.put("pendingUpgrade", upgrades.findByUserIdAndStatus(u.getId(), UpgradeRequest.Status.PENDING).map(UpgradeRequest::getPlanCode).orElse(null));
        return out;
    }

    @PostMapping("/billing/upgrade")
    @Transactional
    public Map<String, Object> requestUpgrade(@RequestBody UpgradeBody body, Authentication auth) {
        AppUser u = me(auth);
        Plan plan = credits.plan(body.plan() == null ? "" : body.plan());
        if (plan.getCode().equals(u.getPlanCode())) throw new AuthException("already_on_plan", 409);
        if (upgrades.findByUserIdAndStatus(u.getId(), UpgradeRequest.Status.PENDING).isPresent()) throw new AuthException("upgrade_pending", 409);
        upgrades.save(new UpgradeRequest(u.getId(), plan.getCode(), clock.instant()));
        return Map.of("pendingUpgrade", plan.getCode());
    }

    @DeleteMapping("/billing/upgrade")
    @Transactional
    public Map<String, Object> cancelUpgrade(Authentication auth) {
        AppUser u = me(auth);
        upgrades.findByUserIdAndStatus(u.getId(), UpgradeRequest.Status.PENDING).ifPresent(upgrades::delete);
        return Map.of("pendingUpgrade", "");
    }

    /** Called by the gateway with the user's own session before it starts a run or a fix. */
    @PostMapping("/billing/charge")
    public Map<String, Object> charge(@RequestBody ChargeRequest body, Authentication auth) {
        Kind kind = "FIX".equals(body.kind()) ? Kind.FIX : Kind.RUN;
        AppUser u = credits.charge(me(auth).getId(), body.cost() == null ? -1 : body.cost(), kind, body.description(),
                body.reference(), Boolean.TRUE.equals(body.team()), body.bugs() == null ? 1 : body.bugs());
        return Map.of("user", UserView.of(u));
    }

    /** Gateway only (shared secret): gives back credits for attempts that could not run. */
    @PostMapping("/internal/refund")
    public Map<String, Object> refund(@RequestBody RefundRequest body, @RequestHeader(value = "X-Internal-Token", required = false) String token) {
        byte[] given = token == null ? new byte[0] : token.getBytes(StandardCharsets.UTF_8);
        if (internalToken.length == 0 || !MessageDigest.isEqual(internalToken, given)) throw new AuthException("forbidden", 403);
        return Map.of("refunded", credits.refund(body.reference(), body.amount() == null ? 0 : body.amount()));
    }
}

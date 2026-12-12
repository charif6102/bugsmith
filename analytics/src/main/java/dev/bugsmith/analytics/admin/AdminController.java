package dev.bugsmith.analytics.admin;

import dev.bugsmith.analytics.auth.AppUser;
import dev.bugsmith.analytics.auth.AppUserRepository;
import dev.bugsmith.analytics.auth.AuthException;
import dev.bugsmith.analytics.billing.CreditService;
import dev.bugsmith.analytics.billing.CreditTransactionRepository;
import dev.bugsmith.analytics.billing.UpgradeRequest;
import dev.bugsmith.analytics.billing.UpgradeRequestRepository;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Admin only: every account with its plan and credits, credit adjustments and upgrade approvals. */
@RestController
@RequestMapping("/api/admin")
public class AdminController {
    public record UserRow(Long id, String name, String email, String role, String plan, int credits, Instant creditsResetAt,
                          Instant createdAt, Instant lastLoginAt, boolean locked, long spentThisPeriod) {
    }

    public record UpgradeRow(Long id, Long userId, String userName, String userEmail, String currentPlan, String requestedPlan, Instant createdAt) {
    }

    public record UserPatch(String plan, Integer addCredits, String role, String note) {
    }

    private final AppUserRepository users;
    private final CreditService credits;
    private final CreditTransactionRepository ledger;
    private final UpgradeRequestRepository upgrades;
    private final Clock clock;
    private final PasswordEncoder encoder;
    private final SecureRandom random = new SecureRandom();

    public AdminController(AppUserRepository users, CreditService credits, CreditTransactionRepository ledger,
                           UpgradeRequestRepository upgrades, Clock clock, PasswordEncoder encoder) {
        this.users = users;
        this.credits = credits;
        this.ledger = ledger;
        this.upgrades = upgrades;
        this.clock = clock;
        this.encoder = encoder;
    }

    /** 14 characters from an alphabet without look-alikes (no 0/O, 1/l/I), with letters and digits. */
    private String temporaryPassword() {
        String letters = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ", digits = "23456789", all = letters + digits;
        StringBuilder b = new StringBuilder();
        b.append(letters.charAt(random.nextInt(letters.length()))).append(digits.charAt(random.nextInt(digits.length())));
        while (b.length() < 14) b.append(all.charAt(random.nextInt(all.length())));
        return b.toString();
    }

    /**
     * For someone who forgot their password: sets a one-time temporary password, shown once to the admin
     * (never stored in clear), and lifts the wrong-password lock. The person changes it on the Account page.
     */
    @PostMapping("/users/{id}/reset-password")
    @Transactional
    public Map<String, Object> resetPassword(@PathVariable Long id, Authentication auth) {
        requireAdmin(auth);
        AppUser target = users.findById(id).orElseThrow(() -> new AuthException("not_found", 404));
        String temporary = temporaryPassword();
        target.setPasswordHash(encoder.encode(temporary));
        target.unlock();
        users.save(target);
        return Map.of("temporaryPassword", temporary);
    }

    /** Checked against the database on every call, so a removed admin loses access at once. */
    private AppUser requireAdmin(Authentication auth) {
        if (auth == null) throw new AuthException("unauthorized", 401);
        AppUser me = users.findByEmail(auth.getName()).orElseThrow(() -> new AuthException("unauthorized", 401));
        if (!me.isAdmin()) throw new AuthException("forbidden", 403);
        return me;
    }

    private UserRow row(AppUser u) {
        Instant now = clock.instant();
        return new UserRow(u.getId(), u.getName(), u.getEmail(), u.getRole().name(), u.getPlanCode(), u.getCreditsRemaining(),
                u.getCreditsResetAt(), u.getCreatedAt(), u.getLastLoginAt(), u.isLocked(now),
                ledger.spentSince(u.getId(), u.getCreditsResetAt().minus(CreditService.PERIOD)));
    }

    @GetMapping("/users")
    public Map<String, Object> users(Authentication auth) {
        requireAdmin(auth);
        List<AppUser> all = users.findAllByOrderByCreatedAtAscIdAsc();
        Map<String, Long> byPlan = all.stream().collect(Collectors.groupingBy(AppUser::getPlanCode, LinkedHashMap::new, Collectors.counting()));
        return Map.of("users", all.stream().map(this::row).toList(), "byPlan", byPlan);
    }

    @PatchMapping("/users/{id}")
    @Transactional
    public Map<String, Object> update(@PathVariable Long id, @RequestBody UserPatch patch, Authentication auth) {
        AppUser admin = requireAdmin(auth);
        AppUser target = users.findById(id).orElseThrow(() -> new AuthException("not_found", 404));
        if (patch.role() != null) {
            AppUser.Role role;
            try { role = AppUser.Role.valueOf(patch.role()); } catch (IllegalArgumentException e) { throw new AuthException("invalid_role", 400); }
            if (role == AppUser.Role.USER && target.isAdmin() && users.countByRole(AppUser.Role.ADMIN) <= 1)
                throw new AuthException("last_admin", 409);
            target.setRole(role);
            users.save(target);
        }
        if (patch.plan() != null && !patch.plan().equals(target.getPlanCode())) {
            credits.changePlan(id, patch.plan());
            upgrades.findByUserIdAndStatus(id, UpgradeRequest.Status.PENDING).ifPresent(r -> r.decide(
                    r.getPlanCode().equals(patch.plan()) ? UpgradeRequest.Status.APPROVED : UpgradeRequest.Status.REJECTED, admin.getId(), clock.instant()));
        }
        if (patch.addCredits() != null && patch.addCredits() != 0) {
            if (Math.abs(patch.addCredits()) > 100_000) throw new AuthException("invalid_amount", 400);
            credits.adjust(id, patch.addCredits(), patch.note());
        }
        return Map.of("user", row(users.findById(id).orElseThrow()));
    }

    @GetMapping("/upgrades")
    public Map<String, Object> upgrades(Authentication auth) {
        requireAdmin(auth);
        var rows = upgrades.findByStatusOrderByCreatedAtAsc(UpgradeRequest.Status.PENDING).stream().map(r -> {
            AppUser u = users.findById(r.getUserId()).orElse(null);
            return new UpgradeRow(r.getId(), r.getUserId(), u == null ? "?" : u.getName(), u == null ? "?" : u.getEmail(),
                    u == null ? "?" : u.getPlanCode(), r.getPlanCode(), r.getCreatedAt());
        }).toList();
        return Map.of("upgrades", rows);
    }

    @PostMapping("/upgrades/{id}/{decision}")
    @Transactional
    public Map<String, Object> decide(@PathVariable Long id, @PathVariable String decision, Authentication auth) {
        AppUser admin = requireAdmin(auth);
        UpgradeRequest r = upgrades.findById(id).orElseThrow(() -> new AuthException("not_found", 404));
        if (r.getStatus() != UpgradeRequest.Status.PENDING) throw new AuthException("already_decided", 409);
        switch (decision) {
            case "approve" -> {
                credits.changePlan(r.getUserId(), r.getPlanCode());
                r.decide(UpgradeRequest.Status.APPROVED, admin.getId(), clock.instant());
            }
            case "reject" -> r.decide(UpgradeRequest.Status.REJECTED, admin.getId(), clock.instant());
            default -> throw new AuthException("invalid_decision", 400);
        }
        upgrades.save(r);
        return Map.of("status", r.getStatus().name());
    }
}

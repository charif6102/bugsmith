package dev.bugsmith.analytics.auth;

import dev.bugsmith.analytics.billing.CreditTransactionRepository;
import dev.bugsmith.analytics.billing.UpgradeRequestRepository;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * What a signed-in person can do with their own account: change the password, download everything
 * stored about them, and delete the account (the rights the GDPR gives people in the EU).
 */
@Service
public class AccountService {
    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final CreditTransactionRepository ledger;
    private final UpgradeRequestRepository upgrades;
    private final Clock clock;

    public AccountService(AppUserRepository users, PasswordEncoder encoder, CreditTransactionRepository ledger,
                          UpgradeRequestRepository upgrades, Clock clock) {
        this.users = users;
        this.encoder = encoder;
        this.ledger = ledger;
        this.upgrades = upgrades;
        this.clock = clock;
    }

    private AppUser signedIn(String email) {
        return users.findByEmail(email).orElseThrow(() -> new AuthException("unauthorized", 401));
    }

    private void confirm(AppUser user, String password) {
        if (password == null || password.length() > 128 || !encoder.matches(password, user.getPasswordHash()))
            throw new AuthException("wrong_password", 403);
    }

    @Transactional
    public void changePassword(String email, String current, String next) {
        AppUser user = signedIn(email);
        confirm(user, current);
        AuthService.checkPassword(next);
        if (encoder.matches(next, user.getPasswordHash())) throw new AuthException("same_password", 400);
        user.setPasswordHash(encoder.encode(next));
        users.save(user);
    }

    /** Everything stored about the person, in a form they can read and keep. Never the password hash. */
    @Transactional(readOnly = true)
    public Map<String, Object> export(String email) {
        AppUser user = signedIn(email);
        Map<String, Object> account = new LinkedHashMap<>();
        account.put("id", user.getId());
        account.put("name", user.getName());
        account.put("email", user.getEmail());
        account.put("role", user.getRole().name());
        account.put("plan", user.getPlanCode());
        account.put("credits", user.getCreditsRemaining());
        account.put("creditsResetAt", user.getCreditsResetAt());
        account.put("createdAt", user.getCreatedAt());
        account.put("lastLoginAt", user.getLastLoginAt());
        List<Map<String, Object>> history = ledger.findByUserIdOrderByCreatedAtAscIdAsc(user.getId()).stream().map(t -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("at", t.getCreatedAt());
            m.put("kind", t.getKind().name());
            m.put("delta", t.getDelta());
            m.put("balanceAfter", t.getBalanceAfter());
            m.put("description", t.getDescription());
            return m;
        }).toList();
        List<Map<String, Object>> requests = upgrades.findByUserIdOrderByCreatedAtAsc(user.getId()).stream().map(u -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("plan", u.getPlanCode());
            m.put("status", u.getStatus().name());
            m.put("createdAt", u.getCreatedAt());
            m.put("decidedAt", u.getDecidedAt());
            return m;
        }).toList();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("exportedAt", clock.instant());
        out.put("account", account);
        out.put("creditHistory", history);
        out.put("upgradeRequests", requests);
        out.put("note", "Your password is stored only as a one-way hash, so it is not part of this export.");
        return out;
    }

    /**
     * Deletes the account and, through the database's ON DELETE CASCADE, its credit history and
     * upgrade requests. The last admin cannot leave while other people still use the site.
     */
    @Transactional
    public AppUser delete(String email, String password) {
        AppUser user = signedIn(email);
        confirm(user, password);
        if (user.isAdmin() && users.countByRole(AppUser.Role.ADMIN) == 1 && users.count() > 1)
            throw new AuthException("last_admin", 409);
        users.delete(user);
        users.flush();
        return user;
    }
}

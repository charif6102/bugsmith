package dev.bugsmith.analytics.auth;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.regex.Pattern;
import dev.bugsmith.analytics.billing.CreditService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Registration and password checks. Error codes are stable keys the web app translates. */
@Service
public class AuthService {
    static final int MAX_ATTEMPTS = 5;
    static final Duration LOCK_FOR = Duration.ofMinutes(15);
    private static final Pattern EMAIL = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$");

    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final Clock clock;
    private final CreditService credits;
    private final String adminEmail;
    /** Compared against when the email is unknown, so both cases take the same time. */
    private final String dummyHash;

    public AuthService(AppUserRepository users, PasswordEncoder encoder, Clock clock, CreditService credits,
                       @Value("${bugsmith.admin-email:}") String adminEmail) {
        this.users = users;
        this.encoder = encoder;
        this.clock = clock;
        this.credits = credits;
        this.adminEmail = normaliseEmail(adminEmail);
        this.dummyHash = encoder.encode("timing-equaliser-not-a-real-password-42");
    }

    public static String normaliseEmail(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }

    static void checkPassword(String password) {
        if (password == null || password.length() < 10 || password.length() > 128
                || !password.chars().anyMatch(Character::isLetter) || !password.chars().anyMatch(Character::isDigit))
            throw new AuthException("weak_password", 400);
    }

    @Transactional
    public AppUser register(String rawName, String rawEmail, String password) {
        String name = rawName == null ? "" : rawName.strip().replaceAll("\\p{Cntrl}", "");
        if (name.length() < 2 || name.length() > 60) throw new AuthException("invalid_name", 400);
        String email = normaliseEmail(rawEmail);
        if (email.length() > 254 || !EMAIL.matcher(email).matches()) throw new AuthException("invalid_email", 400);
        checkPassword(password);
        if (users.existsByEmail(email)) throw new AuthException("email_taken", 409);
        AppUser user = new AppUser(name, email, encoder.encode(password), clock.instant());
        user.recordSuccess(clock.instant());
        // The first account (or the configured admin email) runs the site: it can manage plans and credits.
        if (users.countByRole(AppUser.Role.ADMIN) == 0 || email.equals(adminEmail)) user.setRole(AppUser.Role.ADMIN);
        user = users.saveAndFlush(user);
        return credits.grantSignupCredits(user.getId());
    }

    /** Returns the user when the password matches; locks the account after repeated failures. */
    @Transactional(noRollbackFor = AuthException.class)
    public AppUser authenticate(String rawEmail, String password) {
        String email = normaliseEmail(rawEmail);
        Instant now = clock.instant();
        AppUser user = users.findByEmail(email).orElse(null);
        if (user == null || password == null || password.length() > 128) {
            encoder.matches(password == null ? "" : password, dummyHash);
            throw new AuthException("invalid_credentials", 401);
        }
        if (user.isLocked(now)) throw new AuthException("account_locked", 423);
        if (!encoder.matches(password, user.getPasswordHash())) {
            boolean locked = user.recordFailure(now, MAX_ATTEMPTS, LOCK_FOR);
            users.save(user);
            throw new AuthException(locked ? "account_locked" : "invalid_credentials", locked ? 423 : 401);
        }
        user.recordSuccess(now);
        return users.save(user);
    }
}

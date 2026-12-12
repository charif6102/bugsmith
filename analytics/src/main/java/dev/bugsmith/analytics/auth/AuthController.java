package dev.bugsmith.analytics.auth;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.web.bind.annotation.*;

/** Sign-up, sign-in, sign-out and "who am I", backed by a server-side session (cookie BUGSMITH_SESSION). */
@RestController
@RequestMapping("/api/auth")
public class AuthController {
    public record RegisterRequest(String name, String email, String password) {
    }

    public record LoginRequest(String email, String password) {
    }

    public record PasswordRequest(String current, String next) {
    }

    public record DeleteRequest(String password) {
    }

    public record UserView(Long id, String name, String email, String role, String plan, int credits,
                           Instant creditsResetAt, Instant createdAt) {
        public static UserView of(AppUser u) {
            return new UserView(u.getId(), u.getName(), u.getEmail(), u.getRole().name(), u.getPlanCode(),
                    u.getCreditsRemaining(), u.getCreditsResetAt(), u.getCreatedAt());
        }
    }

    private final AuthService auth;
    private final AppUserRepository users;
    private final SecurityContextRepository contexts;
    private final dev.bugsmith.analytics.billing.CreditService credits;
    private final AccountService account;

    public AuthController(AuthService auth, AppUserRepository users, SecurityContextRepository contexts,
                          dev.bugsmith.analytics.billing.CreditService credits, AccountService account) {
        this.auth = auth;
        this.users = users;
        this.contexts = contexts;
        this.credits = credits;
        this.account = account;
    }

    @PostMapping("/register")
    public Map<String, Object> register(@RequestBody RegisterRequest body, HttpServletRequest req, HttpServletResponse res) {
        AppUser user = auth.register(body.name(), body.email(), body.password());
        startSession(user, req, res);
        return Map.of("user", UserView.of(user));
    }

    @PostMapping("/login")
    public Map<String, Object> login(@RequestBody LoginRequest body, HttpServletRequest req, HttpServletResponse res) {
        AppUser user = auth.authenticate(body.email(), body.password());
        startSession(user, req, res);
        return Map.of("user", UserView.of(user));
    }

    @GetMapping("/me")
    public ResponseEntity<Map<String, Object>> me(Authentication authentication) {
        return users.findByEmail(authentication.getName())
                .<ResponseEntity<Map<String, Object>>>map(u -> ResponseEntity.ok(Map.of("user", UserView.of(credits.current(u.getId())))))
                .orElseGet(() -> ResponseEntity.status(401).body(Map.of("error", "unauthorized")));
    }

    @PostMapping("/logout")
    public Map<String, Object> logout(HttpServletRequest req) {
        HttpSession session = req.getSession(false);
        if (session != null) session.invalidate();
        SecurityContextHolder.clearContext();
        return Map.of("ok", true);
    }

    @PostMapping("/password")
    public Map<String, Object> changePassword(@RequestBody PasswordRequest body, Authentication authentication) {
        account.changePassword(authentication.getName(), body.current(), body.next());
        return Map.of("ok", true);
    }

    /** Everything stored about the signed-in person, as a JSON file to keep. */
    @GetMapping("/export")
    public ResponseEntity<Map<String, Object>> export(Authentication authentication) {
        return ResponseEntity.ok()
                .header("Content-Disposition", "attachment; filename=\"bugsmith-my-data.json\"")
                .body(account.export(authentication.getName()));
    }

    /** Deletes the account after the password is confirmed, and signs out. */
    @PostMapping("/delete")
    public Map<String, Object> delete(@RequestBody DeleteRequest body, Authentication authentication, HttpServletRequest req) {
        AppUser gone = account.delete(authentication.getName(), body.password());
        HttpSession session = req.getSession(false);
        if (session != null) session.invalidate();
        SecurityContextHolder.clearContext();
        return Map.of("ok", true, "id", gone.getId(), "email", gone.getEmail());
    }

    /** Stores the signed-in user in a new session id (prevents session fixation). */
    private void startSession(AppUser user, HttpServletRequest req, HttpServletResponse res) {
        if (req.getSession(false) != null) req.changeSessionId();
        else req.getSession(true);
        SecurityContext ctx = SecurityContextHolder.createEmptyContext();
        ctx.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
                user.getEmail(), null, List.of(new SimpleGrantedAuthority("ROLE_USER"))));
        SecurityContextHolder.setContext(ctx);
        contexts.saveContext(ctx, req, res);
    }
}

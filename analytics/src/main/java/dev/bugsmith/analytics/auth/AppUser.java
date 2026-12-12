package dev.bugsmith.analytics.auth;

import jakarta.persistence.*;
import java.time.Duration;
import java.time.Instant;

/** A registered user, their plan and their credit balance. Only a BCrypt hash of the password is stored. */
@Entity
@Table(name = "app_user")
public class AppUser {
    public enum Role { USER, ADMIN }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 60)
    private String name;
    @Column(nullable = false, length = 254, unique = true)
    private String email;
    @Column(nullable = false, length = 100)
    private String passwordHash;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Role role = Role.USER;
    @Column(nullable = false, length = 20)
    private String planCode = "FREE";
    @Column(nullable = false)
    private int creditsRemaining;
    @Column(nullable = false)
    private Instant creditsResetAt;
    @Column(nullable = false)
    private Instant createdAt;
    private Instant lastLoginAt;
    @Column(nullable = false)
    private int failedAttempts;
    private Instant lockedUntil;

    protected AppUser() {
    }

    public AppUser(String name, String email, String passwordHash, Instant now) {
        this.name = name;
        this.email = email;
        this.passwordHash = passwordHash;
        this.createdAt = now;
        this.creditsResetAt = now;
    }

    public Long getId() { return id; }
    public String getName() { return name; }
    public String getEmail() { return email; }
    public String getPasswordHash() { return passwordHash; }
    public Role getRole() { return role; }
    public boolean isAdmin() { return role == Role.ADMIN; }
    public String getPlanCode() { return planCode; }
    public int getCreditsRemaining() { return creditsRemaining; }
    public Instant getCreditsResetAt() { return creditsResetAt; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getLastLoginAt() { return lastLoginAt; }
    public int getFailedAttempts() { return failedAttempts; }
    public Instant getLockedUntil() { return lockedUntil; }

    public void setRole(Role role) { this.role = role; }
    public void setPasswordHash(String passwordHash) { this.passwordHash = passwordHash; }
    public void setPlanCode(String planCode) { this.planCode = planCode; }
    public void setCreditsRemaining(int credits) {
        if (credits < 0) throw new IllegalArgumentException("credits cannot be negative");
        this.creditsRemaining = credits;
    }
    public void setCreditsResetAt(Instant at) { this.creditsResetAt = at; }

    public boolean isLocked(Instant now) {
        return lockedUntil != null && lockedUntil.isAfter(now);
    }

    /** Records a wrong password; returns true if this attempt locked the account. */
    public boolean recordFailure(Instant now, int maxAttempts, Duration lockFor) {
        failedAttempts++;
        if (failedAttempts >= maxAttempts) {
            failedAttempts = 0;
            lockedUntil = now.plus(lockFor);
            return true;
        }
        return false;
    }

    /** After an admin resets the password: the wrong-password lock no longer applies. */
    public void unlock() {
        failedAttempts = 0;
        lockedUntil = null;
    }

    public void recordSuccess(Instant now) {
        failedAttempts = 0;
        lockedUntil = null;
        lastLoginAt = now;
    }
}

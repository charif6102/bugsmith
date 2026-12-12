package dev.bugsmith.analytics.billing;

import jakarta.persistence.*;
import java.time.Instant;

/** One movement of credits. The ledger explains every balance. */
@Entity
@Table(name = "credit_transaction")
public class CreditTransaction {
    public enum Kind { SIGNUP, MONTHLY_RESET, RUN, FIX, REFUND, ADMIN, PLAN_CHANGE }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    @Column(nullable = false)
    private Long userId;
    @Column(nullable = false)
    private int delta;
    @Column(nullable = false)
    private int balanceAfter;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Kind kind;
    @Column(length = 200)
    private String description;
    @Column(length = 80)
    private String reference;
    @Column(nullable = false)
    private Instant createdAt;

    protected CreditTransaction() {
    }

    public CreditTransaction(Long userId, int delta, int balanceAfter, Kind kind, String description, String reference, Instant at) {
        this.userId = userId;
        this.delta = delta;
        this.balanceAfter = balanceAfter;
        this.kind = kind;
        this.description = description == null ? null : description.substring(0, Math.min(200, description.length()));
        this.reference = reference;
        this.createdAt = at;
    }

    public Long getId() { return id; }
    public Long getUserId() { return userId; }
    public int getDelta() { return delta; }
    public int getBalanceAfter() { return balanceAfter; }
    public Kind getKind() { return kind; }
    public String getDescription() { return description; }
    public String getReference() { return reference; }
    public Instant getCreatedAt() { return createdAt; }
}

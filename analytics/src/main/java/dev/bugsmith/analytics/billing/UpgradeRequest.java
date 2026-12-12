package dev.bugsmith.analytics.billing;

import jakarta.persistence.*;
import java.time.Instant;

/** A user asking to move to another plan; an admin approves or rejects it. */
@Entity
@Table(name = "upgrade_request")
public class UpgradeRequest {
    public enum Status { PENDING, APPROVED, REJECTED }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    @Column(nullable = false)
    private Long userId;
    @Column(nullable = false, length = 20)
    private String planCode;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Status status = Status.PENDING;
    @Column(nullable = false)
    private Instant createdAt;
    private Instant decidedAt;
    private Long decidedBy;

    protected UpgradeRequest() {
    }

    public UpgradeRequest(Long userId, String planCode, Instant at) {
        this.userId = userId;
        this.planCode = planCode;
        this.createdAt = at;
    }

    public void decide(Status status, Long adminId, Instant at) {
        this.status = status;
        this.decidedBy = adminId;
        this.decidedAt = at;
    }

    public Long getId() { return id; }
    public Long getUserId() { return userId; }
    public String getPlanCode() { return planCode; }
    public Status getStatus() { return status; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getDecidedAt() { return decidedAt; }
}

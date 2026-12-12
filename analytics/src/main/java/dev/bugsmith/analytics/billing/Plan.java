package dev.bugsmith.analytics.billing;

import jakarta.persistence.*;

/** A subscription plan. Rows are created by the Flyway migration, not by the application. */
@Entity
@Table(name = "plan")
public class Plan {
    @Id
    @Column(length = 20)
    private String code;
    @Column(nullable = false, length = 40)
    private String name;
    @Column(nullable = false)
    private int monthlyCredits;
    @Column(nullable = false)
    private int priceCents;
    @Column(nullable = false)
    private boolean teamAllowed;
    @Column(nullable = false)
    private int maxBugsPerRun;
    @Column(nullable = false)
    private int sortOrder;

    protected Plan() {
    }

    public String getCode() { return code; }
    public String getName() { return name; }
    public int getMonthlyCredits() { return monthlyCredits; }
    public int getPriceCents() { return priceCents; }
    public boolean isTeamAllowed() { return teamAllowed; }
    public int getMaxBugsPerRun() { return maxBugsPerRun; }
    public int getSortOrder() { return sortOrder; }
}

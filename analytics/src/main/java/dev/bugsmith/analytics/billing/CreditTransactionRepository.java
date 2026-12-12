package dev.bugsmith.analytics.billing;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface CreditTransactionRepository extends JpaRepository<CreditTransaction, Long> {
    List<CreditTransaction> findTop20ByUserIdOrderByCreatedAtDescIdDesc(Long userId);

    List<CreditTransaction> findByUserIdOrderByCreatedAtAscIdAsc(Long userId);

    List<CreditTransaction> findByReference(String reference);

    @Query("select coalesce(sum(-t.delta), 0L) from CreditTransaction t where t.userId = :userId and t.delta < 0 and t.createdAt >= :since")
    long spentSince(Long userId, java.time.Instant since);
}

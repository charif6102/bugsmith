package dev.bugsmith.analytics.billing;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UpgradeRequestRepository extends JpaRepository<UpgradeRequest, Long> {
    Optional<UpgradeRequest> findByUserIdAndStatus(Long userId, UpgradeRequest.Status status);

    List<UpgradeRequest> findByStatusOrderByCreatedAtAsc(UpgradeRequest.Status status);

    List<UpgradeRequest> findByUserIdOrderByCreatedAtAsc(Long userId);
}

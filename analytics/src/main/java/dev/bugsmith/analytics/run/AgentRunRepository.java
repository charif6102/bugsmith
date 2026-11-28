package dev.bugsmith.analytics.run;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface AgentRunRepository extends JpaRepository<AgentRun, Long> {
    List<AgentRun> findBySourceOrderByIdAsc(String source);

    @Query("select distinct r.source from AgentRun r order by r.source")
    List<String> findSources();

    @Modifying
    @Query("delete from AgentRun r where r.source = :source")
    int deleteBySource(String source);
}

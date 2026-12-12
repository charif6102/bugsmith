package dev.bugsmith.analytics.billing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import dev.bugsmith.analytics.auth.AppUserRepository;
import dev.bugsmith.analytics.auth.AuthException;
import dev.bugsmith.analytics.support.DbTest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
@Import(DbTest.ClockConfig.class)
class BillingTest extends DbTest {
    @Autowired MockMvc mvc;
    @Autowired AppUserRepository users;
    @Autowired CreditService credits;

    MockHttpSession signUp(String name, String email) throws Exception {
        var r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"%s\",\"email\":\"%s\",\"password\":\"correct horse 42\"}".formatted(name, email)))
                .andExpect(status().isOk()).andReturn();
        return (MockHttpSession) r.getRequest().getSession(false);
    }

    org.springframework.test.web.servlet.ResultActions charge(MockHttpSession s, int cost, boolean team, int bugs, String ref) throws Exception {
        return mvc.perform(post("/api/billing/charge").session(s).contentType(MediaType.APPLICATION_JSON)
                .content("{\"cost\":%d,\"kind\":\"RUN\",\"description\":\"test run\",\"reference\":\"%s\",\"team\":%s,\"bugs\":%d}"
                        .formatted(cost, ref, team, bugs)));
    }

    @Test
    void firstAccountIsAdminAndEveryoneStartsOnFreeWithItsCredits() throws Exception {
        MockHttpSession owner = signUp("Owner", "owner@example.com");
        MockHttpSession ada = signUp("Ada", "ada@example.com");
        mvc.perform(get("/api/auth/me").session(owner)).andExpect(jsonPath("$.user.role").value("ADMIN"))
                .andExpect(jsonPath("$.user.plan").value("FREE")).andExpect(jsonPath("$.user.credits").value(20));
        mvc.perform(get("/api/auth/me").session(ada)).andExpect(jsonPath("$.user.role").value("USER"));
        mvc.perform(get("/api/billing/me").session(ada)).andExpect(jsonPath("$.transactions[0].kind").value("SIGNUP"))
                .andExpect(jsonPath("$.plan.monthlyCredits").value(20));
    }

    @Test
    void chargesAreLimitedByCreditsAndPlan() throws Exception {
        MockHttpSession s = signUp("Ada", "ada@example.com");
        charge(s, 5, false, 2, "run-1").andExpect(status().isOk()).andExpect(jsonPath("$.user.credits").value(15));
        charge(s, 16, false, 2, "run-2").andExpect(status().isPaymentRequired()).andExpect(jsonPath("$.error").value("insufficient_credits"));
        charge(s, 3, true, 1, "run-3").andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value("plan_required"));
        charge(s, 1, false, 4, "run-4").andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value("too_many_bugs"));
        charge(s, -3, false, 1, "run-5").andExpect(status().isBadRequest());
        mvc.perform(get("/api/billing/me").session(s)).andExpect(jsonPath("$.user.credits").value(15))
                .andExpect(jsonPath("$.spentThisPeriod").value(5)).andExpect(jsonPath("$.transactions[0].delta").value(-5));
        mvc.perform(post("/api/billing/charge").contentType(MediaType.APPLICATION_JSON).content("{\"cost\":1}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void refundsNeedTheGatewaySecretAndNeverExceedTheCharge() throws Exception {
        MockHttpSession s = signUp("Ada", "ada@example.com");
        charge(s, 6, false, 3, "run-42").andExpect(status().isOk());
        String body = "{\"reference\":\"run-42\",\"amount\":100}";
        mvc.perform(post("/api/internal/refund").contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isForbidden());
        mvc.perform(post("/api/internal/refund").header("X-Internal-Token", "wrong").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/internal/refund").header("X-Internal-Token", "test-internal-token").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(jsonPath("$.refunded").value(6));
        mvc.perform(post("/api/internal/refund").header("X-Internal-Token", "test-internal-token").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(jsonPath("$.refunded").value(0));
        mvc.perform(get("/api/auth/me").session(s)).andExpect(jsonPath("$.user.credits").value(20));
    }

    @Test
    void creditsRefillEveryThirtyDaysWithoutRollingOver() throws Exception {
        MockHttpSession s = signUp("Ada", "ada@example.com");
        charge(s, 7, false, 1, "r").andExpect(status().isOk());
        clock.advance(Duration.ofDays(29));
        mvc.perform(get("/api/auth/me").session(s)).andExpect(jsonPath("$.user.credits").value(13));
        clock.advance(Duration.ofDays(2));
        mvc.perform(get("/api/auth/me").session(s)).andExpect(jsonPath("$.user.credits").value(20));
        mvc.perform(get("/api/billing/me").session(s)).andExpect(jsonPath("$.transactions[0].kind").value("MONTHLY_RESET"));
    }

    @Test
    void upgradeRequestsAreApprovedByAnAdminOnly() throws Exception {
        MockHttpSession owner = signUp("Owner", "owner@example.com");
        MockHttpSession ada = signUp("Ada", "ada@example.com");
        mvc.perform(post("/api/billing/upgrade").session(ada).contentType(MediaType.APPLICATION_JSON).content("{\"plan\":\"PRO\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/billing/upgrade").session(ada).contentType(MediaType.APPLICATION_JSON).content("{\"plan\":\"TEAM\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("upgrade_pending"));
        mvc.perform(get("/api/admin/users").session(ada)).andExpect(status().isForbidden());
        mvc.perform(get("/api/admin/upgrades").session(owner)).andExpect(jsonPath("$.upgrades[0].userEmail").value("ada@example.com"));
        long id = jdbc.queryForObject("select id from upgrade_request", Long.class);
        mvc.perform(post("/api/admin/upgrades/" + id + "/approve").session(owner)).andExpect(jsonPath("$.status").value("APPROVED"));
        mvc.perform(get("/api/auth/me").session(ada)).andExpect(jsonPath("$.user.plan").value("PRO")).andExpect(jsonPath("$.user.credits").value(300));
        charge(ada, 3, true, 10, "team-run").andExpect(status().isOk());
        mvc.perform(get("/api/admin/users").session(owner)).andExpect(jsonPath("$.users[1].plan").value("PRO"))
                .andExpect(jsonPath("$.users[1].credits").value(297)).andExpect(jsonPath("$.byPlan.PRO").value(1));
    }

    @Test
    void adminsCanAddCreditsButNotRemoveTheLastAdmin() throws Exception {
        MockHttpSession owner = signUp("Owner", "owner@example.com");
        signUp("Ada", "ada@example.com");
        long ada = users.findByEmail("ada@example.com").orElseThrow().getId();
        long me = users.findByEmail("owner@example.com").orElseThrow().getId();
        mvc.perform(patch("/api/admin/users/" + ada).session(owner).contentType(MediaType.APPLICATION_JSON).content("{\"addCredits\":50,\"note\":\"gift\"}"))
                .andExpect(jsonPath("$.user.credits").value(70));
        mvc.perform(patch("/api/admin/users/" + ada).session(owner).contentType(MediaType.APPLICATION_JSON).content("{\"addCredits\":-500}"))
                .andExpect(jsonPath("$.user.credits").value(0));
        mvc.perform(patch("/api/admin/users/" + me).session(owner).contentType(MediaType.APPLICATION_JSON).content("{\"role\":\"USER\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("last_admin"));
    }

    @Test
    void simultaneousChargesNeverOverspend() throws Exception {
        signUp("Ada", "ada@example.com");
        long id = users.findByEmail("ada@example.com").orElseThrow().getId();
        var pool = Executors.newFixedThreadPool(10);
        List<Future<Boolean>> results = new ArrayList<>();
        for (int i = 0; i < 10; i++) {
            final int n = i;
            results.add(pool.submit((Callable<Boolean>) () -> {
                try { credits.charge(id, 3, CreditTransaction.Kind.RUN, "parallel", "p" + n, false, 1); return true; }
                catch (AuthException e) { return false; }
            }));
        }
        int ok = 0;
        for (var f : results) if (f.get()) ok++;
        pool.shutdown();
        assertThat(ok).isEqualTo(6); // 20 credits / 3 per run
        assertThat(users.findById(id).orElseThrow().getCreditsRemaining()).isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from credit_transaction where kind = 'RUN'", Integer.class)).isEqualTo(6);
        assertThatThrownBy(() -> credits.charge(id, 3, CreditTransaction.Kind.RUN, "x", "y", false, 1))
                .isInstanceOf(AuthException.class).hasMessage("insufficient_credits");
    }

    @Test
    void plansArePublic() throws Exception {
        mvc.perform(get("/api/billing/plans")).andExpect(status().isOk()).andExpect(jsonPath("$.plans[1].code").value("PRO"))
                .andExpect(jsonPath("$.costPerAttempt.team").value(3));
    }
}

package dev.bugsmith.analytics.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import dev.bugsmith.analytics.support.DbTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import(DbTest.ClockConfig.class)
class AuthControllerTest extends DbTest {
    @Autowired MockMvc mvc;
    @Autowired AppUserRepository users;
    @Autowired dev.bugsmith.analytics.billing.CreditTransactionRepository ledger;

    static MockHttpSession sessionOf(MvcResult r) {
        return (MockHttpSession) r.getRequest().getSession(false);
    }

    MvcResult postJson(String url, MockHttpSession session, String json) throws Exception {
        return mvc.perform(post(url).session(session).contentType(MediaType.APPLICATION_JSON).content(json)).andReturn();
    }

    MvcResult register(String name, String email, String password) throws Exception {
        return mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"%s\",\"email\":\"%s\",\"password\":\"%s\"}".formatted(name, email, password))).andReturn();
    }

    MvcResult login(String email, String password) throws Exception {
        return mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"%s\",\"password\":\"%s\"}".formatted(email, password))).andReturn();
    }

    @Test
    void registerSignsTheUserInAndStoresOnlyAHash() throws Exception {
        MvcResult r = register("Ada", "Ada@Example.com", "correct horse 42");
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        assertThat(r.getResponse().getContentAsString()).contains("\"email\":\"ada@example.com\"").doesNotContain("password");
        MockHttpSession session = (MockHttpSession) r.getRequest().getSession(false);
        mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk()).andExpect(jsonPath("$.user.name").value("Ada"));
        String hash = users.findByEmail("ada@example.com").orElseThrow().getPasswordHash();
        assertThat(hash).startsWith("$2").doesNotContain("correct horse");
    }

    @Test
    void rejectsWeakPasswordsBadEmailsAndDuplicates() throws Exception {
        assertThat(register("Ada", "ada@example.com", "short1").getResponse().getContentAsString()).contains("weak_password");
        assertThat(register("Ada", "ada@example.com", "onlyletterslong").getResponse().getStatus()).isEqualTo(400);
        assertThat(register("Ada", "not-an-email", "correct horse 42").getResponse().getContentAsString()).contains("invalid_email");
        assertThat(register("A", "ada@example.com", "correct horse 42").getResponse().getContentAsString()).contains("invalid_name");
        assertThat(register("Ada", "ada@example.com", "correct horse 42").getResponse().getStatus()).isEqualTo(200);
        MvcResult dup = register("Ada 2", "ADA@example.com", "another pass 99");
        assertThat(dup.getResponse().getStatus()).isEqualTo(409);
        assertThat(dup.getResponse().getContentAsString()).contains("email_taken");
    }

    @Test
    void loginWithTheRightPasswordOnly() throws Exception {
        register("Ada", "ada@example.com", "correct horse 42");
        MvcResult wrong = login("ada@example.com", "wrong password 1");
        assertThat(wrong.getResponse().getStatus()).isEqualTo(401);
        assertThat(wrong.getResponse().getContentAsString()).contains("invalid_credentials");
        assertThat(login("nobody@example.com", "correct horse 42").getResponse().getContentAsString()).contains("invalid_credentials");
        MvcResult ok = login(" ADA@example.com ", "correct horse 42");
        assertThat(ok.getResponse().getStatus()).isEqualTo(200);
        mvc.perform(get("/api/auth/me").session((MockHttpSession) ok.getRequest().getSession(false))).andExpect(status().isOk());
    }

    @Test
    void locksTheAccountAfterFiveWrongPasswords() throws Exception {
        register("Ada", "ada@example.com", "correct horse 42");
        for (int i = 0; i < 4; i++) assertThat(login("ada@example.com", "nope nope 1").getResponse().getStatus()).isEqualTo(401);
        MvcResult fifth = login("ada@example.com", "nope nope 1");
        assertThat(fifth.getResponse().getStatus()).isEqualTo(423);
        MvcResult evenRight = login("ada@example.com", "correct horse 42");
        assertThat(evenRight.getResponse().getStatus()).isEqualTo(423);
        assertThat(evenRight.getResponse().getContentAsString()).contains("account_locked");
    }

    @Test
    void meNeedsASessionAndLogoutEndsIt() throws Exception {
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.error").value("unauthorized"));
        MvcResult r = register("Ada", "ada@example.com", "correct horse 42");
        MockHttpSession session = (MockHttpSession) r.getRequest().getSession(false);
        mvc.perform(post("/api/auth/logout").session(session)).andExpect(status().isOk());
        assertThat(session.isInvalid()).isTrue();
    }

    @Test
    void refusesCrossSiteRequestsButNotLocalOnes() throws Exception {
        mvc.perform(post("/api/auth/login").header("Origin", "https://evil.example").contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"a@b.co\",\"password\":\"x\"}")).andExpect(status().isForbidden());
        mvc.perform(post("/api/auth/login").header("Origin", "http://127.0.0.1:4280").contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"a@b.co\",\"password\":\"x\"}")).andExpect(status().isUnauthorized());
    }

    @Test
    void publicAnalyticsStayOpen() throws Exception {
        mvc.perform(get("/api/analytics/health")).andExpect(status().isOk());
    }

    @Test
    void changePasswordNeedsTheCurrentOneAndAStrongNewOne() throws Exception {
        MockHttpSession session = sessionOf(register("Ada", "ada@example.com", "correct horse 42"));
        assertThat(postJson("/api/auth/password", session, "{\"current\":\"wrong pass 99\",\"next\":\"brand new pass 7\"}")
                .getResponse().getContentAsString()).contains("wrong_password");
        assertThat(postJson("/api/auth/password", session, "{\"current\":\"correct horse 42\",\"next\":\"short1\"}")
                .getResponse().getStatus()).isEqualTo(400);
        assertThat(postJson("/api/auth/password", session, "{\"current\":\"correct horse 42\",\"next\":\"correct horse 42\"}")
                .getResponse().getContentAsString()).contains("same_password");
        assertThat(postJson("/api/auth/password", session, "{\"current\":\"correct horse 42\",\"next\":\"brand new pass 7\"}")
                .getResponse().getStatus()).isEqualTo(200);
        assertThat(login("ada@example.com", "correct horse 42").getResponse().getStatus()).isEqualTo(401);
        assertThat(login("ada@example.com", "brand new pass 7").getResponse().getStatus()).isEqualTo(200);
        mvc.perform(post("/api/auth/password").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void exportHasTheAccountAndCreditHistoryButNeverTheHash() throws Exception {
        MockHttpSession session = sessionOf(register("Ada", "ada@example.com", "correct horse 42"));
        MvcResult r = mvc.perform(get("/api/auth/export").session(session)).andReturn();
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        assertThat(r.getResponse().getHeader("Content-Disposition")).contains("bugsmith-my-data.json");
        String body = r.getResponse().getContentAsString();
        assertThat(body).contains("\"email\":\"ada@example.com\"").contains("\"kind\":\"SIGNUP\"")
                .doesNotContain("$2").doesNotContain("passwordHash");
        mvc.perform(get("/api/auth/export")).andExpect(status().isUnauthorized());
    }

    @Test
    void deleteNeedsThePasswordAndRemovesEverything() throws Exception {
        MockHttpSession admin = sessionOf(register("Ada", "ada@example.com", "correct horse 42"));   // first account: admin
        MockHttpSession bob = sessionOf(register("Bob", "bob@example.com", "correct horse 43"));
        Long bobId = users.findByEmail("bob@example.com").orElseThrow().getId();
        assertThat(postJson("/api/auth/delete", bob, "{\"password\":\"nope nope 1\"}").getResponse().getStatus()).isEqualTo(403);
        // the only admin cannot leave while someone else uses the site
        assertThat(postJson("/api/auth/delete", admin, "{\"password\":\"correct horse 42\"}").getResponse().getContentAsString())
                .contains("last_admin");
        assertThat(postJson("/api/auth/delete", bob, "{\"password\":\"correct horse 43\"}").getResponse().getStatus()).isEqualTo(200);
        assertThat(users.findByEmail("bob@example.com")).isEmpty();
        assertThat(ledger.findByUserIdOrderByCreatedAtAscIdAsc(bobId)).isEmpty();    // history went with the account
        assertThat(bob.isInvalid()).isTrue();                                      // signed out
        assertThat(login("bob@example.com", "correct horse 43").getResponse().getStatus()).isEqualTo(401);
        // alone now, the admin may delete their own account
        assertThat(postJson("/api/auth/delete", admin, "{\"password\":\"correct horse 42\"}").getResponse().getStatus()).isEqualTo(200);
    }

    @Test
    void adminCanResetAForgottenPasswordToAOneTimePassword() throws Exception {
        MockHttpSession admin = sessionOf(register("Ada", "ada@example.com", "correct horse 42"));
        MockHttpSession bob = sessionOf(register("Bob", "bob@example.com", "correct horse 43"));
        Long bobId = users.findByEmail("bob@example.com").orElseThrow().getId();
        for (int i = 0; i < 5; i++) login("bob@example.com", "wrong password 9");          // Bob is locked out
        assertThat(login("bob@example.com", "correct horse 43").getResponse().getStatus()).isEqualTo(423);
        assertThat(postJson("/api/admin/users/" + bobId + "/reset-password", bob, "{}").getResponse().getStatus()).isEqualTo(403);
        String body = postJson("/api/admin/users/" + bobId + "/reset-password", admin, "{}").getResponse().getContentAsString();
        String temporary = body.replaceAll(".*\"temporaryPassword\":\"([^\"]+)\".*", "$1");
        assertThat(temporary).hasSize(14);
        assertThat(login("bob@example.com", "correct horse 43").getResponse().getStatus()).isEqualTo(401);
        assertThat(login("bob@example.com", temporary).getResponse().getStatus()).isEqualTo(200);    // unlocked, new password works
        assertThat(users.findByEmail("bob@example.com").orElseThrow().getPasswordHash()).doesNotContain(temporary);
    }
}

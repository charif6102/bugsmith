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
}

// Run with: node --test gateway/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rateLimited } from "../server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** A stand-in for the Spring Boot service: one user, session cookie "s=ok". */
function fakeSpring() {
  return http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const signedIn = (req.headers.cookie || "").includes("BUGSMITH_SESSION=ok");
      if (req.url === "/api/analytics/health") return res.end(JSON.stringify({ status: "ok" }));
      if (req.url === "/api/auth/login") {
        const { password } = JSON.parse(body || "{}");
        if (password !== "right password 1") { res.writeHead(401); return res.end(JSON.stringify({ error: "invalid_credentials" })); }
        res.writeHead(200, { "Set-Cookie": "BUGSMITH_SESSION=ok; Path=/; HttpOnly; SameSite=Strict" });
        return res.end(JSON.stringify({ user: { id: 1, name: "Ada", email: "ada@example.com" } }));
      }
      if (req.url === "/api/auth/me") {
        if (!signedIn) { res.writeHead(401); return res.end(JSON.stringify({ error: "unauthorized" })); }
        return res.end(JSON.stringify({ user: { id: 1, name: "Ada", email: "ada@example.com" } }));
      }
      res.writeHead(404); res.end("{}");
    });
  });
}

async function startGateway(analyticsUrl) {
  const port = 19000 + Math.floor(Math.random() * 900);
  const proc = spawn(process.execPath, [path.join(root, "gateway", "server.mjs")], {
    env: { ...process.env, PORT: String(port), ANALYTICS_URL: analyticsUrl }, stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + "/api/health"); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  return { base, proc };
}

const post = (url, body, headers = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

test("sign-in is forwarded to Spring Boot and its session cookie reaches the browser", async (t) => {
  const spring = fakeSpring().listen(0);
  const { base, proc } = await startGateway(`http://127.0.0.1:${spring.address().port}`);
  t.after(() => { proc.kill(); spring.close(); });

  const bad = await post(base + "/api/auth/login", { email: "ada@example.com", password: "nope" });
  assert.equal(bad.status, 401);
  assert.equal((await bad.json()).error, "invalid_credentials");

  const ok = await post(base + "/api/auth/login", { email: "ada@example.com", password: "right password 1" });
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get("set-cookie");
  assert.match(cookie, /BUGSMITH_SESSION=ok/);
  assert.match(cookie, /HttpOnly/);

  // live runs need a session
  assert.equal((await fetch(base + "/api/runs")).status, 401);
  const list = await fetch(base + "/api/runs", { headers: { Cookie: "BUGSMITH_SESSION=ok" } });
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(await list.json()));
  const me = await fetch(base + "/api/auth/me", { headers: { Cookie: "BUGSMITH_SESSION=ok" } });
  assert.equal((await me.json()).user.name, "Ada");
});

test("cross-site POSTs are refused before reaching the accounts service", async (t) => {
  const spring = fakeSpring().listen(0);
  const { base, proc } = await startGateway(`http://127.0.0.1:${spring.address().port}`);
  t.after(() => { proc.kill(); spring.close(); });
  const r = await post(base + "/api/auth/login", { email: "a", password: "b" }, { Origin: "https://evil.example" });
  assert.equal(r.status, 403);
});

test("accounts fail closed when Spring Boot is down", async (t) => {
  const { base, proc } = await startGateway("http://127.0.0.1:1");
  t.after(() => proc.kill());
  const r = await post(base + "/api/auth/login", { email: "ada@example.com", password: "x" });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, "auth_unavailable");
  const runs = await post(base + "/api/runs", { models: "mock/oracle" }, { Cookie: "BUGSMITH_SESSION=forged" });
  assert.equal(runs.status, 401);
});

test("sign-in attempts are rate limited per address", () => {
  const now = 1_000_000;
  for (let i = 0; i < 10; i++) assert.equal(rateLimited("9.9.9.9", now + i), false);
  assert.equal(rateLimited("9.9.9.9", now + 11), true);
  assert.equal(rateLimited("8.8.8.8", now + 12), false);
  assert.equal(rateLimited("9.9.9.9", now + 61_000), false); // window passed
});

test("HTML pages carry a strict Content-Security-Policy", async (t) => {
  const { base, proc } = await startGateway("http://127.0.0.1:1");
  t.after(() => proc.kill());
  const r = await fetch(base + "/");
  if (r.status === 503) return; // site not built in this checkout
  assert.match(r.headers.get("content-security-policy") || "", /script-src 'self'/);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
});

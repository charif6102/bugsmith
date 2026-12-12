# 🔨 Bugsmith: AI that fixes your code, and proves it

[![CI](https://github.com/charif6102/bugsmith/actions/workflows/ci.yml/badge.svg)](https://github.com/charif6102/bugsmith/actions/workflows/ci.yml) ![python](https://img.shields.io/badge/python-3.10%2B-blue) ![react](https://img.shields.io/badge/React%2019-shadcn%2Fui-black) ![spring](https://img.shields.io/badge/Spring%20Boot%203-Spring%20Security-6db33f) ![tasks](https://img.shields.io/badge/benchmark-15%20bugs%20·%20112%20hidden%20tests-orange) ![license](https://img.shields.io/badge/license-MIT-lightgrey)

**Upload a Python, JavaScript or TypeScript project, say what is wrong, and get the fix back:** the AI finds the cause, edits the code and runs
your tests, then shows every change side by side before you download it, and you can keep asking for changes.
Credits by plan, accounts in PostgreSQL, a Docker sandbox for running strangers' code, and English, French and Spanish.

**And because AI assistants often say "fixed!" when the bug is still there, Bugsmith measures how often they are right.**
It gives an LLM a bug report and a codebase it has never seen. The agent explores the code, reproduces the
bug, patches it and runs the tests, entirely on its own: alone, as a **team** (planner → coder → adversarial
reviewer), or retrying with **Reflexion-style self-critique**. Then **hidden tests it never saw** grade the fix.

A full-stack web app lets anyone replay every step an agent took, compare models bug by bug, and start new
runs live: **React + shadcn/ui** front end in **English, French and Spanish**, a **Node.js** gateway streaming
live events, and a **Spring Boot** service with **Spring Security** accounts, plans and credits in **PostgreSQL**. The agent
engine itself is pure Python with zero dependencies and runs on any laptop: models come from **NVIDIA's API
catalog**, **[OpenRouter](https://openrouter.ai)** or a local **Ollama** model.

![Bugsmith home page](docs/web.png)

## The website

| What you can do | |
|---|---|
| **Try it.** Pick one of the 15 bugs and an AI, press play, and watch the real attempt step by step: files read, code changed, tests run, hidden-test verdict. | ![Replay](docs/web-replay.png) |
| **Compare.** Fix rates, hidden-test pass rates, how often each AI was right when it said "done", and a bug-by-bug head to head of any two AIs. | ![Results](docs/web-results.png) |
| **Run it live.** Signed-in users choose models and bugs and watch every agent work in real time (Server-Sent Events). | ![Sign in](docs/web-login.png) |

**Fix my code.** Upload a Python, JavaScript or TypeScript project (a folder, a .zip or a few files; drag and drop works), or paste code, then describe
the problem. The AI fixes a copy on the Bugsmith server while you watch every step live. Then you see your old code
and the fixed code side by side, removed lines in red and new lines in green, and download the fixed files (one file,
or a .zip). Nothing on the user's computer is touched. Uploads are limited to 200 code and text files and 2 MB, and
each fix is visible only to the person who started it.

**Plans and credits.** Each account has a plan, and its credits refill every 30 days:

| Plan | Credits / month | Team of three AIs | Bugs per run |
|---|---|---|---|
| Free | 20 | no | 3 |
| Pro | 300 | yes | 15 |
| Team | 1500 | yes | 15 |

Each attempt with a paid model costs 1 credit (solo), 2 (reflexion) or 3 (team of three). Offline and local Ollama
models are free. Bugsmith charges credits before a run starts, inside a database row lock, so two requests can
never spend the same credit. It refunds attempts that never reached the model. Every change goes into a credit
history the user can read on the **Account** page.

The first account created becomes the **admin**. The **Admin** page lists every account with its plan, credits and
last sign-in, and lets the admin change plans, add or remove credits, and approve upgrade requests. There are no
card payments yet: **Upgrade** sends a request that the admin approves.

### Architecture

![Architecture](docs/web-architecture.png)

| Part | Stack | Job |
|---|---|---|
| `web2/` | React 19, TypeScript, Vite, Tailwind CSS 4, shadcn/ui (Radix), lucide icons | Pages, replays, live view; EN/FR/ES; light and dark mode |
| `gateway/` | Node.js (no dependencies), Server-Sent Events | REST API, session checks, rate limiting, starts Python runs and streams their events |
| `analytics/` | Java 17+, Spring Boot 3, Spring Security, Spring Data JPA, PostgreSQL, Flyway | Accounts, plans, credits and their history, admin, rankings |
| `bugsmith/` | Python (no dependencies) | The agents, tool sandbox, benchmark and grader |

The gateway asks Spring Boot for rankings and computes the same numbers itself if the service is down, so
replays and results always work. Tests keep the Java and Node.js numbers identical, and both match the Python
benchmark's own summary. `node gateway/server.mjs build-static web2/dist/data` writes a read-only copy of the
site that can be hosted on GitHub Pages.

### Security

- Passwords hashed with **BCrypt** (cost 12), never stored or logged in clear; constant-time checks for unknown emails.
- Server-side sessions in an **HttpOnly, SameSite=Strict** cookie, with a new session id on every sign-in (no session fixation).
- Cross-site requests refused by both the gateway and Spring Boot (Origin check on every state-changing request).
- Sign-in **rate-limited** (10 per minute per address); accounts **lock for 15 minutes** after 5 wrong passwords.
- Live runs spend the owner's API key, so they need a signed-in user, and the gateway **fails closed** if the accounts service is down.
- Credits can only be charged through the user's own session. Refunds need a secret shared by the gateway and Spring Boot, and a fresh secret is made at every start.
- Each "Fix my code" job is visible only to the user who started it. Uploaded file paths are checked (no `..`, no absolute paths, no hidden tool folders) before anything is written.
- Strict **Content-Security-Policy** and security headers; the site loads no third-party scripts, fonts or trackers.
- **Uploaded code never sees the server's secrets**: when the AI runs a user's tests, the process gets only a short list of
  harmless environment variables, never API keys, database passwords or tokens.
- **Sandbox** for servers that accept code from strangers: with `BUGSMITH_SANDBOX=docker`, every test run happens in a
  throwaway container with no network, no Linux capabilities, a non-root user, a read-only file system and limits on
  memory, CPU, processes and time. If Docker is missing, nothing runs. CI proves these limits on a real Docker engine.
- The AI cannot hand back code that does not parse: its "done" is refused until every edited Python file compiles.
  When the project's tests still fail after its change, it tries once more with what it learned, at no extra cost.
- Starting fixes is rate-limited per address (12 a minute), the whole API too (600 a minute).
- Uploaded code is deleted after 30 days (`BUGSMITH_FIX_RETENTION_DAYS`).
- People can **change their password, download all their data and delete their account** (with their uploaded
  code) from the Account page, as the GDPR requires for users in the EU.

### Run the website

Accounts, plans and credits need PostgreSQL 14 or newer. The easiest way on Windows is `setup_database_docker.bat`: with Docker Desktop running, it starts Bugsmith's own PostgreSQL in a container on port 5433 and saves a generated password, so there is nothing to type. With an installed PostgreSQL, run `setup_database.bat` once instead: it creates a
`bugsmith` database and user and writes `database.properties` (never committed). You type the password of
PostgreSQL's admin user yourself. On other systems, create the database yourself, then set `DB_URL`, `DB_USER` and
`DB_PASSWORD`. The tables are created on first start by Flyway migrations.

```bash
setup_database_docker.bat          # Windows, once: PostgreSQL in Docker, no password to type
setup_database.bat                 # or, with an installed PostgreSQL: creates the database
start_web.bat                      # Windows: builds if needed, starts both services, opens http://127.0.0.1:4280
stop_web.bat                       # stops them

# any OS
cd web2 && npm install && npm run build && cd ..
node gateway/server.mjs            # http://127.0.0.1:4280
cd analytics && mvn spring-boot:run   # accounts + rankings on :4290 (Java 17+)
docker compose up --build          # everything in containers, see "Deploy to a server" below
```

### Deploy to a server

`docker compose up -d --build` starts PostgreSQL, Spring Boot and the website (React site, Node gateway and the Python
engine in one image). Put the secrets in a `.env` file next to `docker-compose.yml` (it is never committed):

```bash
BUGSMITH_DB_PASSWORD=a-long-random-password
BUGSMITH_INTERNAL_TOKEN=another-long-random-value
NVIDIA_API_KEY=nvapi-...           # the AI used by "Fix my code"
BUGSMITH_ADMIN_EMAIL=you@example.com
```

The web container is read-only, has no Linux capabilities and keeps fixes and results in volumes. Put a reverse proxy
with HTTPS in front of port 4280 (Caddy, nginx or a cloud load balancer) and set `BUGSMITH_TRUST_PROXY=1` so rate
limits see the real client address. CI builds and starts this whole stack on every change.

| Setting | Default | What it does |
|---|---|---|
| `BUGSMITH_SANDBOX` | `local` | `docker`: run users' code in locked-down containers (use on any public server); `auto`: Docker if available |
| `BUGSMITH_SANDBOX_IMAGE` | `python:3.12-slim` | Image for the sandbox; build your own on top of it to offer packages such as numpy |
| `BUGSMITH_FIX_RETENTION_DAYS` | `30` | Days before uploaded code and fixes are deleted |
| `BUGSMITH_FIX_TIME_LIMIT_MS` | `600000` | A fix is stopped (and refunded) after this time |
| `BUGSMITH_SIGNUPS_PER_DAY` | `3` | New accounts per visitor address per day, so free credits cannot be farmed (this machine is not capped) |
| `BUGSMITH_RATE_LIMITS` | on | `off` disables the per-address limits (load tests only) |
| `BUGSMITH_TRUST_PROXY` | `0` | `1` behind a reverse proxy, to read the client address from `X-Forwarded-For` |
| `BUGSMITH_METRICS_TOKEN` | none | Bearer token for `/api/metrics`; without it, only this machine can read the metrics |
| `BUGSMITH_ADMIN_EMAIL` | none | This account becomes admin when it signs up (otherwise the first account does) |
| `COOKIE_SECURE` | `false` | `true` once served over HTTPS: the session cookie is never sent over plain HTTP |
| `BUGSMITH_HSTS` | `0` | `1` once served over HTTPS: browsers must always use HTTPS (Strict-Transport-Security) |

### Operate it

- **Health**: `GET /api/health` (gateway, accounts service, sandbox mode). Both containers have health checks.
- **Metrics**: `GET /api/metrics` in Prometheus format: requests by status, fixes started/finished/failed and their
  total time, fixes running now, rate-limited requests, uptime.
- **Backups**: `backup_database.bat` saves the database to `backups\` and keeps the 14 newest copies;
  `restore_database.bat` puts one back after you type YES (it saves a safety copy first). On a server:
  `docker compose exec db pg_dump -U bugsmith bugsmith > backup.sql`.
- **Start time**: Spring Boot runs from a packaged jar with lazy beans and class-data sharing, ready for sign-in in
  about 5 seconds (measured in CI).
- **Updates**: the site's files have content hashes, so browsers cache them for a year; a tab left open during an
  update reloads itself once when it needs a page that changed.

## Results

<!-- RESULTS:START -->
Real run on **15 bugs** with free models from NVIDIA's API catalog (Nov 2026), **43 graded runs**, every fix
checked by hidden tests the agents never saw.

**Key findings**
- **Mistral-Large-4 (solo) was the best agent: 12 of 13 graded bugs fixed, 99% of hidden tests passed,
  ~10 tool calls per bug.** (2 of its runs were still waiting on NVIDIA's rate limit at publication time.)
- **Nemotron-3-Ultra-550B: 10/15 in solo and in team mode, but on a different set of bugs.** The
  planner → coder → reviewer team fixed `business_days` and `eventbus_once`, which the solo agent only half-fixed,
  but missed two that solo got. It also used ~2× more tool calls. Multi-agent setups trade cost for recall rather
  than simply being "better".
- **Calibration matters.** When solo Nemotron claimed "fixed and verified", it was right only **64%** of the
  time; Mistral was right **92%** of the time. Almost every failure was a *partial* fix that missed exactly one
  hidden edge case. There were no wrong fixes and no empty patches, and only one run broke an existing test.

| Rank | Agent | Resolved | Rate | Hidden tests passed | Self-check precision | Avg steps | Cost | Cost / fix |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | `nim:mistralai/mistral-large-4-1t-a52b` | 12/13 | **92.3%** | 99.0% | 92.3% | 10.3 | $0.0000 | $0.0000 |
| 2 | `nim:nvidia/nemotron-3-ultra-550b-a55b [team]` | 10/15 | **66.7%** | 96.4% | 66.7% | 36.1 | $0.0000 | $0.0000 |
| 3 | `nim:nvidia/nemotron-3-ultra-550b-a55b` | 10/15 | **66.7%** | 95.5% | 64.3% | 17.9 | $0.0000 | $0.0000 |

| Task | `nim:mistralai/mistral-large-4-1t-a52b` | `nim:nvidia/nemotron-3-ultra-550b-a55b [team]` | `nim:nvidia/nemotron-3-ultra-550b-a55b` |
|---|---:|---:|---:|
| async_gather | ✅ 9/9 | ✅ 9/9 | ✅ 9/9 |
| business_days | ✅ 8/8 | ✅ 8/8 | 🟡 7/8 |
| config_layers | ✅ 9/9 | 🟡 8/9 | 🟡 8/9 |
| csv_quoting | ✅ 8/8 | 🟡 7/8 | ✅ 8/8 |
| dependency_cycles | ✅ 9/9 | 💥 9/9 | 🟡 8/9 |
| eventbus_once | ✅ 6/6 | ✅ 6/6 | 🟡 5/6 |
| json_pointer | ✅ 8/8 | ✅ 8/8 | ✅ 8/8 |
| lru_cache_recency | ✅ 6/6 | ✅ 6/6 | ✅ 6/6 |
| money_split | 🟡 4/5 | 🟡 4/5 | 🟡 4/5 |
| retry_backoff | ✅ 7/7 | ✅ 7/7 | ✅ 7/7 |
| semver_ordering | ✅ 7/7 | ✅ 7/7 | ✅ 7/7 |
| token_bucket | ✅ 8/8 | ✅ 8/8 | ✅ 8/8 |
| url_router | ✅ 8/8 | ✅ 8/8 | ✅ 8/8 |
| markdown_toc | - | ✅ 7/7 | ✅ 7/7 |
| meeting_rooms | - | 🟡 6/7 | ✅ 7/7 |

✅ resolved · 🟡 partial fix · ❌ wrong fix · 💥 broke existing tests · ➖ no change · ⚠️ API error. Cells show hidden tests passed.

<!-- RESULTS:END -->

Columns: **Resolved** = visible *and* hidden tests pass. **Hidden tests** = partial credit.
**Self-check precision** = when the agent said "done and verified", how often it really was.

## Highlights

| | |
|---|---|
| 🤖 **3 agent architectures** | `solo` engineer · `team` of planner/coder/reviewer with feedback rounds · any of them with `--attempts N` reflexion and a coach model |
| 🧪 **Benchmark you can trust** | 15 realistic bugs, 112 hidden tests, anti-tampering, a self-validating benchmark, partial credit, failure taxonomy, calibration metric |
| 🔒 **Sandboxed tools** | path jail, read-only tests, unique-match edits, timeouts plus CPU/memory limits; read-only roles enforced by the harness, not the prompt |
| 📊 **Observability** | live dashboard (SSE streaming of every tool call), self-contained HTML report with charts, diffs and full trajectories |
| ⚙️ **Production details** | 3 providers (NVIDIA, OpenRouter, Ollama), shared rate limiter, parallel workers, resume, retries on every transient network error, quota detection, real $ cost tracking and budgets, context compaction, reasoning-model support |
| ✅ **Tested** | 37 offline tests (fake API server, sandbox escapes, cheating agents, team and reflexion flows, live server) plus CI on Linux and Windows |

## How it works

```mermaid
flowchart LR
    I[issue.md] --> P
    subgraph Team["team strategy"]
      P[Planner<br/>read-only] -- plan --> C[Coder<br/>edits code]
      C -- diff --> R[Reviewer<br/>tests every requirement]
      R -- request_changes --> C
    end
    R -- approve --> G
    C -. "self-check failed" .-> K[Coach<br/>lessons learned] -. "reset + retry" .-> P
    subgraph Sandbox["sandboxed copy of the repo"]
      T[list / read / search / edit / run_python / run_tests]
    end
    P & C & R <--> T
    G[Grader] --> H[restore original tests<br/>+ add HIDDEN tests] --> S[(leaderboard · report.html · dashboard)]
```

More detail in **[docs/DESIGN.md](docs/DESIGN.md)**: why the agent isn't built on a framework, how
read-only roles are enforced, why reflexion never peeks at hidden tests, and what calibration measures.

## The benchmark

Each task is a small realistic Python package, an issue written like a real GitHub issue, visible
tests that **already pass** (the agent has to reproduce the bug itself), hidden tests, and a reference fix.

| Task | Level | Why it's hard |
|---|---|---|
| `async_gather` | hard | asyncio ordering, cancellation on failure, closure late-binding bug in another file |
| `config_layers` | hard | aliasing/mutation in nested dicts plus env-var parsing in a second module |
| `csv_quoting` | hard | needs a real RFC 4180 state machine (quoted newlines, escaped quotes) |
| `dependency_cycles` | hard | cycle detection, diamonds, 3000-deep chains with no recursion allowed |
| `json_pointer` | hard | RFC 6901 escape order, strict index rules, immutability |
| `meeting_rooms` | hard | interval ties, lowest-free-room assignment, merging and clipping across files |
| `money_split` | hard | the float bug hides in a different module than the symptom |
| `semver_ordering` | hard | exact SemVer 2.0 precedence (pre-release identifiers, build metadata) |
| `url_router` | hard | regex escaping, one-segment params, specificity-based precedence, percent-decoding |
| `business_days` | medium | half-open intervals, negative ranges, a generator consumed twice |
| `eventbus_once` | medium | list mutated during iteration, snapshot semantics |
| `lru_cache_recency` | medium | 3 separate bugs in recency and eviction |
| `markdown_toc` | medium | GitHub slug rules, Unicode, code fences, duplicate anchors |
| `retry_backoff` | medium | off-by-one call count, capped backoff, exception filtering, `functools.wraps` |
| `token_bucket` | medium | time-based refill counted twice, capacity cap, off-by-one |

```text
$ python -m bugsmith validate
OK   async_gather     hard    buggy: visible=True hidden=4/9  solution: 9/9
OK   business_days    medium  buggy: visible=True hidden=0/8  solution: 8/8
...                                                    (15/15 tasks OK)
```

Want to add a task? See [docs/ADDING_TASKS.md](docs/ADDING_TASKS.md).

## Quick start

```bash
git clone https://github.com/<you>/bugsmith && cd bugsmith
python -m bugsmith validate                         # prove the benchmark is sound (offline)
python -m bugsmith bench --models mock/oracle,mock/noop --workers 4   # whole pipeline, offline
python -m bugsmith serve                            # dashboard at http://127.0.0.1:8765
```

### Model providers

| Provider | Model id format | Key | Notes |
|---|---|---|---|
| NVIDIA API catalog | `nim:nvidia/nemotron-3-ultra-550b-a55b`, or `nim:auto` | `NVIDIA_API_KEY` (nvapi-…) in `nvidia.env` | free tier, ~40 req/min; `nim:auto` live-tests candidates and picks the best working coding model |
| OpenRouter | `openrouter/free`, `vendor/model` | `OPENROUTER_API_KEY` in `.env` | `--auto-budget` fits the run into the free daily quota |
| Ollama (local) | `ollama/qwen2.5-coder:7b` | none | fully offline and private |

```bash
python -m bugsmith nvidia --models nim:auto2     # check your NVIDIA key and pick 2 working models
python -m bugsmith status                        # OpenRouter quota and credits (costs nothing)

# one model, all tasks, 2 in parallel
python -m bugsmith bench --models nim:auto --workers 2

# compare architectures and models (copy ids from openrouter.ai/models)
python -m bugsmith bench --models <model-a>,<model-b> --strategies solo,team --attempts 2 --max-cost 0.25

# cheap coder + strong reviewer
python -m bugsmith bench --models <cheap-model> --strategies team --reviewer-model <strong-model>

# fix a bug in YOUR project (works on a copy unless --in-place)
python -m bugsmith fix --repo ./my_project --issue "parse_date() crashes on 2026-02-30" --strategy team
```

Every run writes `results/<run>/leaderboard.md`, `results.json`, a full `report.html` (charts, diffs,
every step of every agent) and one JSON trajectory per task. `python -m bugsmith merge` combines runs.

> ⚠️ Free endpoints have rate limits and may keep your prompts. Don't use them on private code.
> On Windows, double-click `run_nvidia.bat`, `run_benchmark.bat` or `start_dashboard.bat`. Runs are resumable
> (`--resume`), survive network drops (failed requests are retried and cut-off tasks re-run, never counted
> as model failures), and keep the PC awake while they run.

![HTML report](docs/report.png)

## Reproduce the results

```bash
python -m bugsmith bench --models <model> --strategies solo,team --workers 4 --out results/main
python -m bugsmith report results/main   # rebuild the report at any time
```

## Project layout

```
bugsmith/
  agent.py       agent loop, role prompts, terminal tools, context compaction
  strategies.py  solo / team orchestration, reflexion attempts, best-attempt selection
  tools.py       sandboxed workspace, 8 tools, JSON schemas
  llm.py         dependency-free OpenRouter client (retries, cost, reasoning models) + scripted client
  evaluate.py    parallel/resumable harness, hidden-test grader, partial credit, taxonomy, leaderboard
  report.py      self-contained HTML report with SVG charts and a trajectory viewer
  server.py      web dashboard: launch runs, stream agents live over SSE
  cli.py         list · validate · bench · fix · serve · report · merge
web2/            React + shadcn/ui site in 3 languages (try it, replays, results, compare, live runs, accounts)
gateway/         Node.js API gateway with live event streaming, plus its tests
analytics/       Spring Boot service: accounts, plans, credits (PostgreSQL + Flyway), admin, rankings, with tests
benchmark/tasks/ 15 tasks (issue, buggy repo, hidden tests, reference solution)
tests/           38 offline tests
docs/            DESIGN.md, ADDING_TASKS.md
```

```bash
python -m unittest discover -s tests -t .    # run the test-suite
node --test gateway/test/*.test.mjs          # gateway tests
cd analytics && mvn test                     # analytics tests
pip install -e .                             # optional: adds a `bugsmith` command
```

## Roadmap

- [x] Docker sandbox for running users' code
- [ ] Card payments (Stripe) instead of admin-approved upgrades
- [ ] A subset of SWE-bench Lite (real GitHub issues)
- [ ] pass@k with temperature sampling plus a model-based patch selector
- [ ] repository map (tree-sitter-style symbol index) for large codebases

## License

MIT

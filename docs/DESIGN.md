# Design notes

Why Bugsmith is built the way it is. These are the trade-offs I would discuss in an interview.

## 1. The agent is a loop, not a framework

`Agent.run()` is about 100 lines: send messages plus tool schemas to the model, execute the tool calls,
append the observations, and repeat until a *terminal tool* is called. Every role (solo, planner, coder,
reviewer) is the same class with three knobs:

| Knob | Solo | Planner | Coder | Reviewer |
|---|---|---|---|---|
| System prompt | engineer workflow | investigate, plan | implement plan | adversarial QA |
| Workspace tools | read + edit + run | read + run | read + edit + run | read + run |
| Terminal tool | `finish` | `submit_plan` | `finish` | `submit_review` |

Read-only roles are enforced **by the harness, not by the prompt**: a planner that calls
`write_file` gets an error observation, and the file is never touched (covered by a test).

## 2. Safe tools

- **Path jail**: every path is resolved and must stay inside the workspace (`../../etc/passwd` is refused).
- **Tests are read-only** and only `.py` files can be edited.
- `replace_in_file` requires a **unique exact match**. This removes the most common LLM editing
  failure (editing the wrong occurrence) and gives the model actionable errors.
- Subprocesses run with a timeout and, on POSIX, CPU and memory limits, so an infinite loop in a
  patch can't hang the machine.
- Tool errors are returned to the model as observations and never crash the loop. Malformed JSON
  arguments, unknown tools and models that stop calling tools (they get nudged) are all handled.

## 3. Context management

Old tool outputs are compacted (the last 6 stay intact) and long outputs are truncated in the
middle (head + tail kept). This keeps long sessions inside small context windows and cuts cost
without losing the agent's own reasoning. For reasoning models, `reasoning_details` blocks are
passed back with tool calls, as OpenRouter requires.

## 4. Honest evaluation

The number on the leaderboard has to mean something:

- **Hidden tests.** The agent sees the issue and the visible tests (which *already pass* on the
  buggy code, so it must reproduce the bug itself). Grading adds hidden tests it never saw.
- **Tamper-proof.** Before grading, the original visible tests are restored. Deleting or editing
  them gains nothing (there is a test for this).
- **Self-validating benchmark.** `bugsmith validate` proves that for every task the visible tests
  pass on the buggy code, the hidden tests fail on it, and both pass with the reference solution.
- **Partial credit and a failure taxonomy.** Each run is classified as resolved / partial fix (more
  hidden tests than the buggy baseline) / wrong fix / broke existing tests / no change / API error.
  "The model is bad" is not a useful finding; "it fixes the main symptom but misses edge cases" is.
- **Calibration.** *Self-check precision* = among runs where the agent's own checks said "done"
  (finished, code changed, tests pass, reviewer approved), the share that actually pass the hidden
  tests. An agent that is confidently wrong is worse in production than one that says it failed.

## 5. Reflexion without cheating

Multi-attempt mode retries only on signals the agent could see in real life: it did not finish,
nothing changed, the visible tests fail, or the reviewer rejected the fix. **Hidden tests are never
used for these decisions.** Between attempts the repo is reset and a *coach* call turns the failed
log into specific lessons for the next attempt. If no attempt passes its own checks, the
best-scoring attempt is kept (snapshot and restore), so a retry can never make the result worse.

## 6. Team mode

Planner → coder → reviewer, with up to `--review-rounds` cycles of reviewer feedback. The reviewer's
prompt makes it extract every requirement from the issue and write its own check for each one.
That is exactly where single agents fail: they fix the example in the issue and miss the edge cases.
Different roles can use different models (`--reviewer-model`), so you can test "cheap coder +
strong reviewer" against "strong model alone" at equal cost.

## 7. Engineering details

- **Zero dependencies.** HTTP via `urllib`, tests via `unittest`, server via `http.server`, charts as
  hand-made SVG. It runs on any machine with Python 3.10+, including an old laptop.
- **Parallel and resumable.** `--workers N` runs tasks in a thread pool (the work is I/O-bound on
  the API). `--resume` skips finished runs, which helps with rate-limited free models.
- **Robust API client.** Exponential backoff with jitter on 408/429/5xx, real $ cost from
  OpenRouter's `usage` accounting, and per-task cost budgets.
- **Dashboard security.** It binds to localhost, and cross-origin POSTs are refused, so another
  website open in your browser can't start paid runs.

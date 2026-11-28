# Adding a benchmark task

```
benchmark/tasks/<task_id>/
  task.json        {"id", "title", "difficulty": "medium"|"hard", "skills": [...]}
  issue.md         the bug report the agent receives, written like a GitHub issue
  repo/            the buggy package + tests/ (visible tests that PASS on the buggy code)
  hidden_tests/    test_hidden.py, the grading tests the agent never sees
  solution/        reference fix: only the files that change, same paths as in repo/
```

Rules for a good task:

1. **Every hidden test must follow from `issue.md`.** If a requirement isn't written in the issue,
   don't test it. A task is unfair if a perfect engineer couldn't pass it from the issue alone.
2. **The visible tests pass on the buggy code**, so the agent has to reproduce the bug itself.
3. **Prefer bugs that need understanding**: multiple interacting bugs, a root cause in a different
   module than the symptom, specs with edge cases (ties, empty input, negatives, mutation, ordering).
4. **Make it deterministic.** Inject clocks and sleeps; keep async timings generous.

Then check it:

```bash
python -m bugsmith validate --tasks <task_id>
for i in $(seq 20); do python -m bugsmith validate --tasks <task_id> | grep -c OK; done   # flakiness
python -m bugsmith bench --models mock/oracle --tasks <task_id>
```

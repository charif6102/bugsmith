# Changelog

## 1.0.0 (December 2026)

Bugsmith becomes a product: people fix their own Python code with it, pay with credits, and their data is protected.

### Fix my code
- Admins can reset a forgotten password from the Admin page: a one-time temporary password is shown once, the
  wrong-password lock is lifted, and the person picks a new password on their Account page.
- Python, JavaScript and TypeScript projects: Python tests run with pytest when it is installed, otherwise with a
  built-in runner that understands unittest classes and pytest-style test functions, JavaScript/TypeScript tests with
  Node's built-in runner (`node --test`); broken JavaScript is caught with `node --check`; both are coloured.
- Upload a project folder, a .zip or files (drag and drop), paste code, or start from nothing and let the AI write it.
- The AI gets the project up front and goes straight to the change; tests are found anywhere (`tests/` or `test*.py`).
- Old and new code side by side, removed lines in red and new lines in green, with the exact change highlighted,
  Python syntax colours, folded unchanged lines and a whole-file view; one column on phones.
- Download one fixed file, a .zip, or a .patch for `git apply`; follow-up requests continue from the current code,
  as a conversation.
- Live progress (step N of 20), a Stop button with credits refunded, a 10-minute limit, and "It works" /
  "It doesn't work" feedback.
- The AI cannot finish while a file it edited is not valid Python, and when the project's tests still fail after
  its change it tries once more with what it learned, at no extra cost.

### Plans, credits and accounts
- Free, Pro and Team plans with credits refilled every 30 days; fixes priced by the size of the code.
- Accounts, plans, credits and their full history in PostgreSQL (Flyway migrations), with atomic charges.
- Admin page: accounts, plans, credits, upgrade requests, and Fix my code statistics.
- Change password, download my data and delete my account (with all uploaded code).

### Security
- A Docker sandbox for code from strangers: no network, no capabilities, non-root, read-only, resource limits.
- Uploaded code never sees the server's secrets; uploads are checked and deleted after 30 days.
- Rate limits, a daily cap on new accounts per address (free credits cannot be farmed), Secure cookies and HSTS
  behind HTTPS, no stack traces sent to browsers, CodeQL scanning, Dependabot and `npm audit` in CI.

### Speed and operations
- Spring Boot ready for sign-in in about 5 seconds (packaged jar, lazy beans, class-data sharing).
- Pages and languages load on demand (the app's own code went from 380 KB to 74 KB); site files and large
  answers are compressed; hashed assets cached for a year; a tab reloads itself once after an update.
- One production Docker image (site, gateway, engine), a hardened Compose file, health checks, Prometheus
  metrics, database backup and restore scripts, and a CI job that starts the whole stack.

### Quality
- Python, gateway, site and Java tests (on real PostgreSQL) run in CI on Linux and Windows, plus ruff lint.
- Translation checks keep English, French and Spanish complete and consistent.
- Every page fits phones down to 320 px wide.

## 0.2.0
- The benchmark: solo, team and Reflexion agents on 15 real bugs graded by hidden tests, with replays and a
  React website in English, French and Spanish.

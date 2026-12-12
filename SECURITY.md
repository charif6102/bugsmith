# Security

## Reporting a problem

Please do not open a public issue for a security problem. Use GitHub's private report instead:
**Security → Report a vulnerability** on this repository. You will get an answer within a week.

## How Bugsmith protects people and their code

- Passwords are hashed with BCrypt; sessions live in HttpOnly, SameSite=Strict cookies (Secure behind HTTPS).
- Cross-site requests are refused; sign-in, password changes and account deletion are rate-limited, and accounts
  lock after five wrong passwords.
- Code people upload never sees the server's secrets. On a public server, set `BUGSMITH_SANDBOX=docker`: every run
  of their code happens in a throwaway container with no network, no capabilities, a non-root user, a read-only file
  system and limits on memory, CPU, processes and time.
- Uploaded code is visible only to its owner and deleted after 30 days, or at once when the account is deleted.
- Dependencies are kept current by Dependabot; CodeQL scans the TypeScript, Python and Java code on every change.

See "Security" and "Deploy to a server" in the README for the details and settings.

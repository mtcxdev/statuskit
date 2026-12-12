# Staging and initial self-hosted preview

Use a separate Worker, D1 database, HTTPS origin and generated credentials. Do not reuse production data or API keys. This is the remaining operational release gate, not a claim of a completed Cloudflare deployment.

## 1. Local and remote readiness

- Run npm ci, npm test, npm run build. Review the CI result on the exact intended commit.
- Authenticate Wrangler and verify the intended account with npx wrangler whoami.
- Create a dedicated D1 database (npx wrangler d1 create statuskit-staging). Pick a unique Worker name and its actual HTTPS origin. Configure via npm run setup; initially disable monitoring, alerts, push, optional mail, receipts and external probes. Keep gated signup enabled for initial setup.
- Run npm run preflight. Verify the printed Worker, database UUID, origin and flags. This is a local configuration check only.
- Run npm run deploy. Reuse the reviewed settings and confirm the staging target and migration prompt. Check /api/health and /api/ready; both must return 200 with ok:true. Verify an unrecognized host cannot serve the console. Do not enable unrestricted registration.
- Register the owner using the private code; create two workspaces/projects and invite a viewer. Verify isolation and revocation. Enable the relevant auth options separately with staging-only credentials.

## 2. Integration matrix (only enabled providers)

| Area | Required evidence |
| --- | --- |
| Monitoring | Approved owned HTTP/DNS and heartbeat checks; pause, cron, unknown/stale state, failure and recovery; TLS and other probe-backed targets through an isolated trusted probe. |
| Incidents | Automatic opening/recovery, maintenance, escalation and dependency behavior with dummy recipients. |
| Authentication | Actual TOTP enrollment/recovery, verified-email/password-reset delivery and linked GitHub OAuth callback when enabled; secure cookies and session revocation. |
| Public status | Publication/unpublication, mapped hostname isolation, history, feeds, badges and calendar; subscribe, confirm, update preferences, remove. |
| Email receipts | Staging Resend sender and approved recipient; signed delivered and provider test bounce/complaint events; suppressed recipient does not receive new mail. |
| Web Push | Supported real browsers, permission prompts, registration and generic notification; logout/revocation. |

Record pass/fail/skipped, date, commit and environment for every row. Never send unsolicited test messages. A disabled integration may remain unverified but must be explicitly identified as such in preview release notes.

## 3. Capacity and isolation

The current scheduler claims at most four due monitors per minute per scheduled invocation; the nominal ceiling is 240 claims/hour, not 100 simultaneous one-minute monitors. Lease expiry, network timeouts and external providers can reduce effective capacity. For a 60-second interval start with at most four active checks across the installation, then measure before increasing; longer intervals share the same budget. A single minute cron dispatches all due groups; simultaneous due groups share the same invocation budget. Multiple regional probes and HTTP/MCP steps consume additional subrequests. Measure actual Worker CPU, request/subrequest counts, D1 rows read/written, scheduler lag, stale/unknown coverage and queue depth in Cloudflare metrics under representative load. The local SQLite benchmark is not a billing or throughput estimate. Do not increase limits without measurements.

Keep operator-reviewed target allowlists and deny arbitrary tenant-configured destinations. The HTTPS URL filter and exact allowlist do not pin resolved IPs; restrict probe egress, review owned host DNS and enforce edge abuse controls. Independently review tenant isolation and security before unrestricted or shared hosting.

## 4. Upgrade and rollback

For any existing database, first verify a recoverable D1 backup or Time Travel restore point using the account's supported Cloudflare controls, and preserve the existing Worker version and original environment/secrets separately. Test a restore on isolated data before production changes. Apply migrations to staging and repeat the runtime checks. A successful migration followed by failed deployment leaves the database upgraded; rolling back Worker code alone does not reverse schema changes. Do not restore over live data without a recovery plan and explicit approval. Use the current Cloudflare documentation for account-specific backup/restore operations.

## 5. Release decision

A gated preview can be approved when the intended deployment configuration and its enabled integrations pass staging, residual risks are documented, and the owner approves the release. Do not claim a production security audit, full upstream parity or unrestricted hosting. Do not tag, merge or deploy production automatically from CI. Record actual release evidence in release-checklist.md.

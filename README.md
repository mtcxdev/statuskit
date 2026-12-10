# StatusKit

Cloudflare-first monitoring and incident communication platform. Open-source, MIT licensed. This branch implements **checkpoint 1: foundation**, not a working uptime monitor.

## Implemented

- Email/password sign-up (operator registration code required), login, hashed revocable eight-hour sessions and rate limits.
- Multiple workspaces and projects; default project on creation; membership role model and server-side ownership checks.
- Overview, monitor drafts and settings with responsive server-rendered TypeScript UI and light/dark theme.
- Draft schema for HTTP, TCP, DNS, WebSocket, heartbeat, PostgreSQL, MySQL, Redis, domain, EVM, Solana, MCP and SSL. Drafts do not make network requests.
- D1 migration, local SQLite integration tests and CI.

The initial UI is intentionally server-rendered, with no React or Hono dependency yet. No scheduled checks, incidents, alert delivery or public status pages are implemented. No measured availability is displayed. Do not deploy as an unrestricted public signup service; email verification, password recovery, OAuth, TOTP, membership invitations and independent security review are pending. Workspace-level membership is enforced; project-specific membership grants are not yet implemented.

## Local setup

Node 24 and npm required. Clone this repository and check out the foundation branch while under review.

```sh
npm install
cp .dev.vars.example .dev.vars
```

On Windows CMD use `copy .dev.vars.example .dev.vars` instead.

Generate two independent random values:
```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```
Set AUTH_PEPPER (at least 32 characters) and SIGNUP_CODE (at least 16 characters) in .dev.vars. Keep the pepper backed up securely: rotating it invalidates existing password hashes. Blank example values do not enable authentication or registration.

```sh
npx wrangler d1 migrations apply DB --local
npm run dev
npm test
npm run typecheck
```

Open the localhost URL printed by Wrangler. Register using the code, create a workspace, add projects and monitor drafts. Localhost or HTTPS is required for the secure session cookie.

## Cloudflare deployment

1. Authenticate with `npx wrangler login`; verify the intended account.
2. Run `npx wrangler d1 create statuskit` and replace the zero UUID in wrangler.jsonc with your database ID.
3. Apply migrations: `npx wrangler d1 migrations apply DB --remote`.
4. Deploy: `npm run deploy`.
5. Set secrets: `npx wrangler secret put AUTH_PEPPER` and `npx wrangler secret put SIGNUP_CODE`. Use independent random values; do not reuse development secrets.
6. Visit the Workers HTTPS URL. Sign up and create a workspace. Remove SIGNUP_CODE after onboarding to disable new registrations.

D1 is the only required persistent service for this checkpoint. Later checkpoints will add Durable Objects for check state and coordination, Cron Triggers, optional Queues, and optional probes. Cloudflare runtime and costs depend on usage. No external Postgres/Hyperdrive is needed here. See [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/).

## Security boundaries

No user-controlled target is fetched in this checkpoint. URL monitor drafts reject embedded credentials, query strings and fragments; more complete target validation and secret storage must precede actual checks. Never place credentials in a target field. Network execution must include a reviewed SSRF/redirect policy, bounded timeouts and response sizes, and a separate trusted probe design for unsupported protocols. Password hashing uses per-user salt, a server-side HMAC pepper and PBKDF2-SHA256 (100,000 iterations); benchmark real Workers CPU and review before wider use. Rate limits are per keyed IP/email, not a full abuse-prevention system. Auth POSTs require same-origin requests. Resource caps are 20 workspaces per creator, 50 projects per workspace and 100 drafts per project, intended as initial resource guards, not billing plans.

## Roadmap and attribution

See [roadmap](docs/roadmap.md). StatusKit is inspired by OpenUptime's documented capabilities. This checkpoint is independently written; it does not copy OpenUptime's implementation or deployment configuration. If future code is reused, retain all relevant MIT notices and attribution.

## Verification

All 59 source-level tests passed on Node.js 24.22.1 at commit a333f0e, using real in-memory SQLite with a simulated D1 binding. The test environment lacked npm and tsc. Compiler typechecking, npm install, hosted CI, real Wrangler runtime, visual browser audit and deployment remain unverified.

# StatusKit

Cloudflare-first monitoring and incident communication platform. Open-source, MIT licensed. This branch implements **checkpoint 7B: integration adapters, audit history and objective alerts**, with monitoring disabled by default.

## Implemented

- Email/password sign-up (operator registration code required), login, hashed revocable eight-hour sessions and rate limits.
- Multiple workspaces and projects; default project on creation; membership role model and server-side ownership checks.
- Overview, monitor drafts and settings with responsive server-rendered TypeScript UI and light/dark theme.
- Draft schema for HTTP, TCP, DNS, WebSocket, heartbeat, PostgreSQL, MySQL, Redis, domain, EVM, Solana, MCP and SSL. Drafts do not make network requests; all 13 monitor types can be activated when configured.
- D1 migration, local SQLite integration tests and CI.

The initial UI is intentionally server-rendered, with no React or Hono dependency yet. Scheduled HTTP, DNS A-record, heartbeat, EVM/Solana RPC, RDAP domain expiration, MCP reachability, and optional TCP/Redis/WebSocket/TLS/PostgreSQL/MySQL probe checks are implemented; automatic incidents and initial alert delivery are implemented; opt-in public status pages are implemented. The console reports observed check success, not time-based uptime. Do not deploy as an unrestricted public signup service; email verification, password recovery, OAuth, TOTP and independent security review are pending. Workspace-level membership is enforced; project-specific membership grants are not yet implemented.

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

D1 is the only required persistent service for this checkpoint. Cron Triggers invoke a bounded D1-backed scheduler; Optional external probes are included; Durable Objects and optional Queues remain future scaling work. Cloudflare runtime and costs depend on usage. No external Postgres/Hyperdrive is needed here. See [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/).

## Security boundaries

Only exact operator-approved HTTPS targets can be fetched (including configured RDAP and probe endpoints); DNS queries use a fixed resolver. URL monitor drafts reject embedded credentials, query strings and fragments; more complete target validation and secret storage must precede actual checks. Never place credentials in a target field. Network execution must include a reviewed SSRF/redirect policy, bounded timeouts and response sizes, and a separate trusted probe design for unsupported protocols. Password hashing uses per-user salt, a server-side HMAC pepper and PBKDF2-SHA256 (100,000 iterations); benchmark real Workers CPU and review before wider use. Rate limits are per keyed IP/email, not a full abuse-prevention system. Auth POSTs require same-origin requests. Resource caps are 20 workspaces per creator, 50 projects per workspace and 100 drafts per project, intended as initial resource guards, not billing plans.

## Roadmap and attribution

See [roadmap](docs/roadmap.md). StatusKit is inspired by OpenUptime's documented capabilities. This checkpoint is independently written; it does not copy OpenUptime's implementation or deployment configuration. If future code is reused, retain all relevant MIT notices and attribution.

## Verification

All 275 source-level tests passed on Node.js 24.22.1 at commit 7c58244, using real in-memory SQLite, simulated D1, mocked Worker network responses and local TCP socket/HTTP probe fixtures (249 previous tests plus 26 advanced monitoring and objective tests). No live subscriber emails were sent. No live notifications were sent. The test environment lacked npm and tsc. Compiler typechecking, npm install, hosted CI, real Wrangler runtime, visual browser audit and deployment remain unverified.

## Enable monitoring (checkpoint 2A)

After applying both D1 migrations, set MONITORING_ENABLED to "true" in Wrangler vars and HTTP_TARGETS to a JSON string containing exact canonical HTTPS URLs, e.g. ["https://example.com/health"]. Redeploy. Only approve endpoints you own or have permission to monitor; trust their DNS and all request side effects. No arbitrary URL fetching, user-controlled headers, credentials, query strings, IP literals, nonstandard ports or redirect following. This is an operator allowlist, not a general SSRF solution. DNS rebinding and unsafe approved endpoints are outside the guarantee; external pinned-address probes remain planned. DNS names are sent to Cloudflare's fixed public DoH resolver (A records only).

Create a draft and activate it. HTTP expects 2xx and optionally a case-sensitive keyword in a response capped at 64 KiB. DNS reports NXDOMAIN or no A record as down, resolver failures as unknown. Heartbeat activation shows a one-time token: send POST /api/heartbeat with Authorization: Bearer <token>. No body is required. Pausing revokes the key; activation again generates a new one. First heartbeat evaluation occurs after the interval plus a 60-second grace period. Heartbeat status is sampled, not instantaneous.

The one-minute cron claims up to four due monitors using an atomic D1 UPDATE and two-minute leases. Results and next-check scheduling are committed atomically with a lease fence. A crashed invocation can repeat an outbound check after lease expiry; stored results are deduplicated by monitor/slot. No missed slots are backfilled or treated as successful. This small-installation scheduler handles at most four checks per minute per normal tick; oversubscription causes delay. Retains 500 observations per monitor, exposes the latest 100 in history. The overview calculates observed success over retained determinate checks in the last 24h and mean successful latency; this is not an uptime SLA or complete daily history. Rollups and higher-throughput scheduling remain planned. Disable MONITORING_ENABLED to halt new checks and heartbeats; previously in-flight checks may finish.

Actual Workers/D1 runtime and network behavior require smoke testing before production. No deployment has been initiated.

## Extended adapters (checkpoint 2B)

EVM and Solana use the same exact operator-approved HTTPS allowlist (HTTP_TARGETS), with fixed read-only JSON-RPC methods eth_blockNumber and getHealth respectively. They validate JSON-RPC version, request ID, and result type; this is endpoint responsiveness, not chain finality or sync verification. No arbitrary RPC methods or authentication headers yet.

RDAP domain checks require RDAP_TARGETS, a JSON string containing entries such as [{"domain":"example.com","url":"https://rdap.verisign.com/com/v1/domain/example.com"}]. Configure the correct registry/authoritative RDAP URL for your domain. Only exact configured URLs are fetched, without redirects. Expiration events within 30 days are reported with a warning result code (still up); expired domains are down; missing/ambiguous metadata is unknown. Registrar and registry expiration may differ. See RFC 9083. Automatic RDAP discovery is not implemented.

### Optional external probe

TCP connectivity, unauthenticated Redis PING, WebSocket HTTP/1.1 upgrade and TLS certificate validation require the included Node 24 probe. The Worker and probe each require a matching operator-maintained allowlist. No arbitrary public targets, ports, commands or protocol payloads are accepted from users. Private targets are allowed only by explicit probe configuration; isolate the probe network and apply an egress firewall. The probe relies on trusted operator DNS/configuration, not DNS pinning or a general SSRF defense.

1. Copy probe/targets.example.json to probe/targets.json, replace the examples with approved targets. Each entry maps (type,target) to a trusted host/port/path/TLS configuration. Use tls:true for secure Redis or WebSocket; ssl always validates TLS. Never use an untrusted target mapping. Do not commit private topology or credentials.
2. Generate a 64-character lowercase hex token with Node crypto.randomBytes(32). Set PROBE_TOKEN in the probe process environment and as a Worker secret (wrangler secret put PROBE_TOKEN). Use TLS and a private/authenticated ingress or reverse proxy; the probe itself listens on loopback HTTP by default. Never expose its raw HTTP port publicly. Use an exact HTTPS /check URL in PROBE_URL.
3. Configure PROBE_TARGETS in Worker vars as a JSON string of matching [{ "type":"tcp", "target":"api.example.com:443" }] entries. Set PROBE_URL to the HTTPS endpoint, enable monitoring and redeploy. Start the probe with node probe/server.mjs (optional PROBE_CONFIG, PORT and PROBE_HOST). Docker: build from probe/ as context; mount your targets file read-only at /config/targets.json and inject PROBE_TOKEN at runtime. Put it behind a TLS reverse proxy.
4. Create a matching draft and activate. Probe outages/configuration errors are unknown, not target failures. The probe accepts eight concurrent authenticated commands and caps input at 4 KiB; network reads are capped at 8 KiB. Use a trusted ingress rate limit. No arbitrary connection credentials, authenticated Redis, WebSocket application frames or database queries. TLS validation includes trust chain and hostname, with 30-day warning code. PostgreSQL, MySQL, MCP reachability, hourly rollups and configured regional orchestration are now included below.

## Checkpoint 2C: database, MCP and regional monitoring

Apply migration 0003 after 0001 and 0002. PostgreSQL probes send SSLRequest and validate the S/N response. MySQL/MariaDB probes validate a protocol-v10 greeting; explicit connection refusal is unknown. No authentication, queries, database data or database TLS negotiation. These are protocol-reachability checks, not proof that a database is ready to serve authenticated queries.

MCP checks use an exact approved HTTPS URL in HTTP_TARGETS. MCP_PROTOCOL selects the installation-wide protocol version: 2025-11-25 (default), 2025-06-18, 2025-03-26 or 2026-07-28. The legacy check validates initialize, and attempts to close a returned session; the modern check validates server/discover. JSON and bounded SSE responses are accepted. No tools are called, no OAuth or credentials are sent; 401/403 are unknown. Schema drift, full client lifecycle and authenticated MCP checks are still pending. References: https://modelcontextprotocol.io/ and https://blog.modelcontextprotocol.io/posts/2026-07-28/.

Regional probes: deploy identical allowlisted probe configurations at two or three trusted locations. Use a shared PROBE_TOKEN secret for this first implementation. Set REGION_PROBES to a JSON object mapping region IDs to distinct exact HTTPS /check URLs. Set REGION_RULES to a JSON array such as [{"type":"tcp","target":"api.example.com:443","regions":["eu","us","asia"]}]. Keep the matching PROBE_TARGETS entry and a valid default PROBE_URL. Only the six external probe types support regional coordination at present. Each configured endpoint is queried concurrently; a strict majority of all configured regions is needed for up or down, otherwise unknown. No local fallback for regional rules. Region labels are operator assertions; verify the deployment locations independently. Aggregate latency is the mean of winning observations; individual results are retained in raw history. All regions share the monitor timeout. A regional check uses up to three requests, not one. Per-monitor UI region editing, HTTP regional probes, per-region credentials and capacity improvements remain planned.

Hourly rollups preserve up/down/unknown counts and successful network latency sums/counts, transactionally via an insert trigger. Migration backfills only retained raw observations, so older pruned history cannot be recovered. Hourly buckets are UTC, retained approximately 365 days on new observations per monitor; idle monitors are not pruned until new checks arrive. Read /api/hourly?w=<workspace>&p=<project>&id=<monitor>&days=7 with a browser session (1/7/30/90 days). Missing buckets are not success. The overview still uses retained raw 24h measurements, not time-based availability. No SLA claims. Raw retention remains 500 checks. Monitor configuration and scheduler remain bounded and disabled by default.

## Incident detection and alerting (checkpoint 3A)

Apply migration 0004 after the earlier migrations. By default two consecutive failed observations open an incident; two consecutive successes resolve it. Unknown observations break both streaks. Maintenance windows suppress new incidents and reset failure streaks when a check is observed during the window; observations and recovery remain recorded. A single-level dependency suppresses new incidents unless the parent monitor is up (no chains or cycles). Existing incidents remain open until recovery. Pause/reactivation and policy changes reset streaks. Existing historical observations are not replayed to create incidents. Acknowledge open incidents, append notes, and save postmortems after recovery. Windows currently use UTC Unix milliseconds in the initial console.

Initial alerting supports webhook JSON, Slack incoming webhooks and Discord webhooks. Set ALERT_DESTINATIONS as a Worker secret containing an object keyed by destination alias, e.g. {"ops":{"kind":"webhook","url":"https://example.com/hooks/statuskit","project_id":"<32 hex project id>"}}. Each destination must be explicitly scoped to a project ID; only that project's administrators can create channels using it. Keep the URL secret, use trusted endpoints, and set ALERTS_ENABLED=true in Wrangler vars then deploy. Add channels from Alerting. Channel configuration is installation-operator managed; no arbitrary user-controlled URLs. Alerts include only incident event metadata and monitor name; no target or raw response. Delivery is at-least-once, with a stable Idempotency-Key header (receiver must deduplicate), four claims per cron tick, lease fencing, five attempts and exponential retry for network failures, 408/429/5xx. Other non-2xx responses are terminal. Provider-specific Retry-After is not honored yet. Disable alerts to stop new delivery; pending jobs remain queued; disabling a channel cancels jobs when claimed. Existing in-flight deliveries may finish. Alerting is independent of monitor execution. No live notifications were sent during tests. Escalation, assignment, reminders, additional channels, delivery pruning and polished incident UI remain pending.

## Checkpoint 3B: routing, escalation and integrations

Apply migration 0005 after 0004. Assign open incidents to an existing owner/admin/member of the same workspace. Assignment history is retained; assignment itself does not send an alert. Workspace invitation management is still pending.

Administrators can set each monitor to all normal channels, selected normal channels, or none. Selected channel IDs must belong to the same project. Escalation-only channels receive one escalation per unacknowledged incident when the configured threshold is reached, then recovery if that channel had an opening/escalation delivery. Reminder intervals and escalation delays are 5–1440 minutes, or 0 to disable. At most 10 reminders per incident. Automation requires a currently down monitor, no active maintenance or failed dependency, and an open, unacknowledged incident. Acknowledgement or resolution cancels queued reminder/escalation jobs when they are claimed. No per-person on-call schedule or multi-tier escalation yet. Quiet hours are per channel, expressed in UTC minutes since midnight (0–1439), with overnight wrap supported. Both fields empty disables quiet hours. Delivery defers to the end of quiet hours without spending a retry; this includes recovery messages. Jobs for the same incident and channel are ordered so recovery cannot overtake a queued opening. In-flight requests may finish after policy changes. Terminal delivery records are pruned after 90 days in bounded batches, except records of still-open incidents. Historical incident events remain.

Additional destination kinds in ALERT_DESTINATIONS (each entry also requires project_id):

| Kind | Fields |
| --- | --- |
| telegram | token, chat_id (numeric string) |
| teams | url (approved Microsoft workflow host, signed query permitted) |
| ntfy | url (HTTPS server origin with trailing slash), topic, optional token |
| pagerduty | routing_key |
| lark | url (unsigned Lark/Feishu custom bot webhook) |
| email | from, to, api_key (Resend; verified sender and authorized account required) |

Keep all provider credentials in the Worker secret. Resend is an optional external email provider, not required infrastructure. Provider HTTP acceptance does not guarantee downstream delivery; Telegram/Lark successful HTTP responses also require an application-level success acknowledgement. Provider rejection is terminal. Signed Lark, APNs, browser push, native Cloudflare email and provider-specific retry headers remain pending. No live messages are sent by tests. Configuration UI is intentionally initial, with UTC-minute fields and comma-separated IDs pending dashboard refinement.

## Checkpoint 4A: dashboard and historical analytics

Overview and monitor inspection now use persistent hourly aggregates, with 24h/7d/30d/90d ranges (24 UTC hourly buckets or 7/30/90 UTC calendar-day buckets including the current partial bucket). Observed success excludes unknown results; latency is a weighted mean across successful measured checks. Empty buckets remain empty, and charts do not connect across missing latency buckets. Recent raw observations remain independent of the selected date range. Monitor list search covers name/type/target and supports state filters and 20-row pagination. Monitor detail offers activation, pause and draft deletion, and editing name, interval and timeout while paused or draft. Type and target are fixed to protect historical identity. Workspace/project administrators can rename their scopes. Existing authentication and permissions are preserved. These are server-rendered pages with no new client runtime dependency. Account recovery, team invitations, broader editing/deletion, and browser-based responsive/visual verification remain pending for subsequent work.

## Checkpoint 4B: workspace teams and account security

Apply migration 0006. Owners can invite admins, members and viewers; admins can invite/manage only members and viewers. Owners cannot be removed or demoted through the console; self-role changes are disallowed. Invitation codes are random, hashed at rest, expire after 48 hours and are consumed atomically with membership creation. Share the code privately out of band with the intended recipient; they must already have an account with the matching email. The current gated registration system does not verify email ownership, so the invitation code is the actual proof of invitation; do not share codes publicly. Invitation redemption rechecks the inviter's authority. Up to 20 live invites and 100 members per workspace. Removing/demoting a member clears their incident assignments. Invitations expire automatically and old records are cleaned in bounded batches. No automatic email invitation delivery, password recovery, email verification, OAuth or TOTP yet.

Password changes require current password, confirmation and a rate-limited authenticated request. Password rotation revokes all sessions atomically, including the current browser; login issuance is fenced against a concurrent change. Settings list session expiration/current status without displaying session hashes, and support revoking other sessions or all sessions. Requests already authorized before revocation may finish. Maintenance and quiet-hour forms use UTC date/time inputs rather than Unix milliseconds/minutes, preserving the existing numeric API inputs. This is still a self-hosted gated preview, not an unrestricted production identity system.

## Checkpoint 5A: public status pages

Apply migration 0007. In Status pages, owners/admins can create up to ten pages per project, with unique immutable installation-wide slugs, public titles/descriptions, classic or compact templates, light/dark/system themes and a fixed accent palette. Each page supports up to 50 explicitly selected same-project monitors with public aliases, groups and ordering. Drafts are private; a page must contain a component before publication. Publishing exposes the selected monitors' retained 90-day check counts, including data recorded before publication. Unpublish to disable all public routes; responses use no-store. Public data already copied by visitors cannot be recalled. No public monitor target, credentials, internal IDs, maintenance reason, raw response, incident notes, or postmortems are serialized. Public aliases/descriptions must themselves be safe for disclosure.

Public URL: `/status/<slug>`; JSON `/status/<slug>/status.json`; RSS `/status/<slug>/rss.xml`; Atom `/status/<slug>/atom.xml`; SVG badge `/status/<slug>/badge.svg`. Embed the badge using an ordinary Markdown image link or HTML img element. Automatic generic incident summaries are disabled by default and limited to incidents opened after component addition and current publication. Enabling summaries can expose eligible prior incidents from that publication period. Maintenance windows for selected components show only dates and public names. Missing/stale checks, paused monitors and globally disabled monitoring produce unknown health (active scheduled maintenance is displayed independently). Observed success is not time-weighted uptime. No fabricated observations. Current statuses are sampled; public reads are uncached and not an atomic multi-query snapshot. Custom domains, manual public incident updates, calendar feeds, subscription confirmation/unsubscribe, subscriber email delivery and visual browser verification remain pending.

## Checkpoint 5B: public communications

Apply migration 0008. Operators may attach a verified Cloudflare Worker custom domain and set STATUS_DOMAINS to a JSON hostname-to-page-slug map (e.g. {"status.example.com":"my-service"}). Configure DNS/TLS and the Worker custom domain in Cloudflare first; the app does not create domains or verify ownership. Do not map the admin hostname. The mapped host exposes only the matching status page, its public feeds and subscription actions. Root and feed aliases work. Never accept arbitrary tenant DNS claims. Calendar feed: /status/<slug>/maintenance.ics (UTC iCalendar, no private maintenance reasons).

Administrators can publish public announcements with investigating, identified, monitoring or resolved labels. These are separate from internal incidents and do not override observed health. Updates appear on the public page, JSON and feeds; publication is immediate, limited to one per five minutes and 500 per page. No edit/withdrawal UI yet. Unpublishing hides updates; earlier announcements are excluded after republishing.

Optional subscriber email: set STATUS_ORIGIN to the exact trusted HTTPS console origin, STATUS_MAIL_FROM to a verified Resend sender email, and Worker secrets STATUS_MAIL_KEY (Resend API key) and STATUS_TOKEN_SECRET (independent random value of at least 32 characters). Keep the token secret stable; rotating it invalidates existing email links. Enable subscriptions for a published page. Confirmation expires after 24 hours. GET links render confirmation forms; POST performs the action. Unsubscribe works even after unpublication and removes the subscription and queued jobs. Admins see confirmed/pending counts and can disable subscriptions. Addresses are not included in public output. The confirmation queue limits new registrations globally to 20 per rolling hour and 200 addresses per page; duplicate requests are silent, pending registrations expire, and no arbitrary mail body is accepted from visitors. Add Cloudflare edge rate limits and anti-abuse controls before public use. This is intentionally bounded, not a bulk email platform.

Confirmed subscribers receive manually published announcements only; automatic monitor incident emails and maintenance notifications are pending. The separate D1 mail queue claims four jobs per tick, retries transient failures up to five attempts, uses stable provider idempotency keys and rechecks subscription/publication before sending. In-flight sends may finish after unsubscribe. No live email, DNS provisioning or provider verification has occurred. Resend is optional; status pages work without email. Delivery is at-least-once, not guaranteed downstream receipt.

## Developer API (checkpoint 6A)

Apply migration 0009. Workspace owners and admins can create project-scoped, expiring API keys in Settings. Only the initial creation response reveals the token. Keys are hashed at rest, read-only or monitor-management scoped, limited to 20 active keys per project, 1–90 day lifetime and 60 requests per fixed UTC minute per key. Creator removal, demotion below admin, or password rotation permanently revokes their keys. Revocation blocks subsequent requests; requests already authorized may finish. No browser session is accepted as API authentication. See [Developer API reference](docs/api.md). Keys cannot bypass activation allowlists or global monitoring disablement. See checkpoint 6B below for MCP and configuration import/export.

## Checkpoint 6B: MCP and configuration as code

Apply migration 0010. MCP endpoint `/mcp` supports stateless JSON responses using the 2025-11-25, 2025-06-18 and 2025-03-26 initialize handshake. Every request uses the existing project-scoped bearer key and rate limit. Read keys expose seven read tools; manage keys additionally expose four write tools. MCP mutations use the same REST dispatcher; no activation (heartbeat activation can reveal credentials), key administration, cross-project actions or arbitrary commands. Tool output is untrusted data. Clients must support custom bearer headers and legacy Streamable HTTP. OAuth, modern 2026 discovery, streaming and live MCP client interoperability remain pending. See [MCP setup](docs/mcp.md).

Monitor configuration exports use a version 1 JSON document, with stable per-project keys. GET /api/v1/config?page=1 (up to 20 entries, pages 1–5), POST /api/v1/config/preview, POST /api/v1/config/import. Imports are create-only and atomic per request; repeat identical configurations are unchanged and conflicting keys reject the entire batch. Preview is advisory; apply rechecks configuration and capacity, and concurrent conflicting inserts fail the database constraint. Imports never activate monitors or modify/delete existing ones. Split files into batches of at most 20 monitors and 8 KiB per request. Only name, type, target, interval and timeout are exported; no stored credentials, secrets, keys, history, policies or alerts. Targets can still contain private topology or path information, so inspect before committing. Use environment/secret management for activation configuration. There is no drift reconciliation, YAML parser or full infrastructure backup yet. See [API reference](docs/api.md).

## Checkpoint 7A: HTTP workflows and observed-check objectives

Apply migration 0011. In monitor details, edit a draft or paused HTTP monitor's workflow JSON. Empty array restores the legacy GET check. Each workflow contains 1–3 sequential GET/HEAD requests, each with an explicit list of 1–10 expected non-redirect HTTP statuses and up to five assertions. First URL must equal the canonical approved monitor target; every URL must be in HTTP_TARGETS at configuration, activation and execution. No redirects, credentials, custom request headers, request bodies, scripting, data extraction or substitution between steps. A single monitor timeout covers the entire workflow; each response body is capped at 64 KiB. A failed step terminates the workflow; only bounded step/result codes and overall latency are retained. Legacy keyword must be empty when a workflow is configured; saving a workflow clears the keyword. This is constrained synthetic read-only monitoring, not a general API automation engine. Use only targets and GET/HEAD endpoints you are authorized to monitor. See docs/advanced.md.

Set an optional observed-success objective from 90.00% to 99.99% in basis points (9900 = 99%). The report uses the latest 720 completed UTC hourly buckets, excluding the partial hour during which a new target was configured. Changing the target resets its evaluation start; saving the same target preserves it. It reports determinate successes, failures, unknown counts, measured success rate, fractional allowed failures, remaining budget and breach status. Missing observations and unknown results are not counted as successes or failures; no-data reports have null success and breach. This is not time-weighted SLA availability. Breach is reported in the UI/API only; alert dispatch for SLO breaches, full JSON Schema validation, authenticated multi-step transactions and historical objective versioning remain pending.

## Checkpoint 7B: integrations and audit history

Apply migration 0012. New ALERT_DESTINATIONS kinds (each requires project_id): `logstream` with canonical approved operator-managed HTTPS `url` ending in `/v1/logs` and `token` (workspace ingestion key `ls_` followed by 64 hex characters); `github` with `repository` (`owner/repo`) and `token` (fine-grained token restricted to that repository, Issues write permission). Create channels in Alerting as usual. LogStream receives OTLP JSON incident and objective events with bounded service/event/reference/delivery attributes, no monitor target or raw response. GitHub creates one issue attempt per opening delivery, with generic text, sanitized monitor label and incident reference; no automatic close or comments. A durable attempt fence prevents automatic retry of an uncertain submission, trading completeness for duplicate avoidance. Inspect GitHub manually if outcome is uncertain. Configure private/appropriate destinations and monitor aliases before enabling; public repositories can expose issue titles. No live integrations were invoked.

Audit history is transactionally generated by SQLite triggers for monitor creation/deletion/config changes/activation/pause, membership changes, key creation/revocation, public-page publication, incident events and objective transitions. Scope in Settings is current project plus workspace-level membership events, admin/owner only. GET /api/v1/audit is restricted to project-specific events. Records store action, entity ID and timestamp, not credentials, bodies or raw targets. No actor identity, IP address, full request history, immutable external archive or comprehensive audit coverage; retention is 90 days with bounded pruning.

Objective notifications are disabled per monitor by default. Enable in monitor details (owner/admin) or POST /api/v1/monitors/:id/slo-alerts with {"enabled":1}. Both global monitoring and alerting must be enabled. At most four due objectives are evaluated per cron tick, once per completed hour; a durable fence emits only breach/recovery transitions, and no-data does not clear a breach. Normal configured per-monitor channels receive these events through a separate durable queue using the existing adapter, quiet-hour, lease and retry behavior. GitHub and PagerDuty are excluded from objective alerts. Recovery notifications do not imply the service is presently operational. Changing objective targets resets evaluation; disabling alerts stops future delivery when checked, but in-flight sends may finish. These are observed-check budgets, not time-weighted uptime. Web Push/VAPID, actor-attributed comprehensive audit, full JSON Schema, live provider tests and previous parity gaps remain pending.

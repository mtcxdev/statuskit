# Changelog

## Unreleased

- Foundation: D1 migrations, accounts, workspace/project scopes, draft monitors and server-rendered console.

- Checkpoint 2A: bounded scheduled HTTP/DNS/heartbeat checks, operator target approval, fenced leases, retained history and monitor activation/pause.

- Checkpoint 2B: fixed RPC calls, configured RDAP lookup and optional allowlisted TCP/Redis/WebSocket/TLS probe.

- Checkpoint 2C: PostgreSQL/MySQL reachability, MCP discovery/initialize, hourly rollups and configured regional quorum.

- Checkpoint 3A: transactional incident lifecycle, maintenance and dependency policies, project-scoped webhook/Slack/Discord deliveries with leased retries.

- Checkpoint 3B: assignment, monitor routing, escalation/reminders, UTC quiet hours, bounded delivery retention and six additional notification adapters.

- Checkpoint 4A: rollup-based dashboard, monitor inspection, state filters/search/pagination and scoped configuration editing.

- Checkpoint 4B: one-time workspace invitations, member role management, password rotation, session revocation and UTC date/time inputs.

- Checkpoint 5A: opt-in public status pages, component aliases and grouping, branding, history, generic incidents, JSON/RSS/Atom and SVG badges.

- Checkpoint 5B: operator-mapped public-only domains, manual announcements, maintenance calendar and confirmed subscriber mail queue.

- Checkpoint 6A: scoped expiring API keys, hashed storage, rate limits, revocation and versioned REST monitor management.

- Checkpoint 6B: stateless bearer-authenticated MCP tools, stable configuration identity and create-only config export/preview/import.

- Checkpoint 7A: bounded HTTP workflows, header/body/JSON assertions and observed-check error budgets.

- Checkpoint 7B: scoped LogStream/GitHub integration adapters, transactional entity audit history and objective transition delivery queue.

- Checkpoint 7C: bounded JSON Schema assertions, network-only PWA and session-scoped generic Web Push signals.

- Checkpoint 8A: fix reported TypeScript form error, fail closed on malformed status-domain maps, handle expired push registrations, add migration integrity tests and local D1/bundle CI gates.

- Checkpoint 8B: isolate cron workloads, actual local Wrangler request and heartbeat cron smoke, reproducible dependency lock and dependency audit gate.

- Checkpoint 8C: explicit console origin isolation, readiness endpoint, queued alert routing recheck, channel scope and stale-login safeguards, reduced automation batch and responsive form refinements.

- Fix real browser form login by using strict-origin referrer policy while retaining same-origin CSRF checks; temporary Chromium inspection passed and harness removed.

- Feature-parity 9A: optional verified-email gate, verified-address password recovery, leased account email queue and session/API key revocation on reset.

- Feature-parity 9B-1: encrypted TOTP, session-bound enrollment, replay prevention, single-use recovery codes, credential revocation on factor changes.

- Feature-parity 9B-2: GitHub OAuth with explicit linking, state/PKCE, optional TOTP enrollment requirement, and interactive environment/deployment setup.

- Feature-parity 10A: optional HTTP slow-response threshold, degraded health, performance incident transitions and REST configuration.

- Feature-parity 10B: operator-scoped HTTP request profiles with fixed methods, headers, authentication and bodies; conditional guided setup and secret placeholders.

- Feature-parity 10C-1: nine DNS record types, scoped answer checks, expected value assertions and optional authenticated-data policy.

- Feature-parity 10C-2: MCP capability assertions, bounded legacy inventory, explicit structural SHA-256 baseline and lease-fenced observation.


- 11A: recurring maintenance, multi-tier incident escalation and transitive dependencies.
- 11B–C: automatic and manual public incident communications, component preferences, subscriber administration, confirmation/recovery links, mail observability, signed receipt processing and suppression.
- 12A–B: application hardening, host isolation and status endpoint performance, actual Worker subscriber/role smoke, populated communication upgrades and hosted Chromium layout/form/keyboard audit.
- Release preparation: remove temporary browser harness, add local deployment preflight, validate deployment flag values and consolidate staging/release documentation. Production staging remains a release gate.

- Optional registration code: fresh guided setup defaults to open signup; explicit restricted and closed modes, with legacy policy compatibility.

- Console icons: self-hosted Bootstrap Icons 1.13.1 SVG subset, accessible icon actions, navigation and metric icons; explicit text retained for primary and destructive confirmation actions.

- Replace inline expandable console forms with compact anchored, dismissible popovers; preserve existing submission, role checks, and confirmation fields.

- Monitor creation: optional bounded pre-save test, immediate atomic activation or explicit draft, and list pause/resume. Preserve operator target approval and separate diagnostic results from historical monitoring.

- Public identity: original StatusKit mark across console, status pages, favicon and PWA; self-hosted Montserrat; public landing and license, privacy, terms, security and cookie information pages.

- Refine console sidebar: compact context popover, grouped navigation, accent active indicator, account footer and mobile navigation.

- Unify public and console neutral light/dark design tokens, add public theme controls, and size UI icons at 1em without shrinking action hit areas.

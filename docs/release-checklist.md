# StatusKit release gates

This branch is a gated self-hosted preview, not an unrestricted hosted monitoring service. Do not merge or tag solely because the Node source tests pass.

## Required checks
- [x] Hosted CI: dependency install, strict TypeScript, source suite, Wrangler dry-run bundle and disposable local D1 migrations all green at `13ca2dd`. [Run 48756349758](https://github.com/mtcxdev/statuskit/actions/runs/48756349758).
- [x] Generate and review package-lock.json from hosted npm installation; CI uses npm ci. Registry and integrity metadata validated. Dependency audit is a separate CI gate.
- [x] Verified locked dependency CI and audit result at e4f08da ([run 48757653395](https://github.com/mtcxdev/statuskit/actions/runs/48757653395)); npm reported zero vulnerabilities. No permanent browser screenshot suite or artifact upload is required.
- [x] Actual local Wrangler HTTP/cron smoke at e13df39 ([CI run 48757314222](https://github.com/mtcxdev/statuskit/actions/runs/48757314222)): signup/login/logout, CSRF, workspace creation, REST, MCP initialize, heartbeat scheduling and persistence, publication/unpublication and credential revocation.
- [ ] Expand actual-runtime verification to workspace role changes, subscriber actions, other cron groups and populated database upgrade. Source tests already cover these features with simulated bindings.
- [x] Sampled actual Chromium browser form login and desktop overview, tablet monitors, mobile dark settings and mobile public page; inspected four screenshots and verified no page-level horizontal overflow at f2979f5 ([run 48759520233](https://github.com/mtcxdev/statuskit/actions/runs/48759520233)). Fixed browser login 403 caused by the referrer policy; temporary browser harness removed.
- [ ] Complete all-screen browser and keyboard accessibility coverage, PWA installation and actual notification permissions on supported devices.
- [ ] Run production-like CPU/subrequest/SQL-read/write benchmarks under the intended Cloudflare plan. Four due checks per minute is an initial bound, not a capacity guarantee. Regional probes and multiple queues increase request counts. Measure queue lag and missed check coverage; do not claim uptime for unmeasured intervals.
- [ ] Independently review SSRF, DNS rebinding, cross-tenant permissions, revocation, CSRF, rate limits and public data redaction. Exact operator allowlists are not public DNS/IP pinning. Never enable unrestricted tenant-defined targets. Use owned, reviewed endpoints, dedicated trusted probe deployment and egress controls. Review public and console host isolation after DNS changes.
- [ ] Configure a fresh staging account with independent secrets and dummy endpoints. Verify Cloudflare bindings, migrations, cron, probe TLS and actual providers (including push); avoid real customer messages. Backup D1 and stable encryption/auth secrets before upgrading production. Keep monitoring/alerting/push disabled until verified.
- [x] Reviewed OpenUptime README and remaining feature gaps in docs/parity-review.md. Documented the remaining gaps in OAuth/TOTP, modern MCP authorization, project-specific membership, complete JSON Schema and full OpenUptime parity. Do not market as fully equivalent.
- [ ] Review license and setup instructions; record exact tested commit and environments. Merge and release only after explicit owner approval and accepted residual risks.

## Local smoke commands

Use Node 24 and npm. On the review branch:

```sh
npm ci --no-audit --no-fund
npm run typecheck
npm test
npx wrangler deploy --dry-run --outdir /tmp/statuskit-bundle
npx wrangler d1 migrations apply DB --local
npm run dev
```

Configure .dev.vars from the blank example first. Keep any local state separate from production. A dry run does not validate real remote bindings or deploy an application. The all-migrations tests use real SQLite, not the D1 runtime. A successful local smoke test is not a production load or security audit.

## Findings addressed in 8A

- Latest 7C hosted CI: npm installation succeeded, typecheck failed at src/ui.ts(44,323), tests skipped. Fixed the numeric hidden field without weakening compiler settings.
- Invalid custom-domain mapping previously defaulted to an empty map, unintentionally enabling normal console routes. Now rejects requests until corrected. Hostname matching includes a normalized trailing dot.
- An expired push device could occupy a unique endpoint and block re-registration until cleanup; remove the expired device before registration. Live-session endpoint ownership remains enforced.
- Added sequential migration tests, including a seeded version-1 database and integrity/foreign-key verification.

Remaining issues are tracked as release gates, not represented as completed.

## 8B changes

- Split cron processing into independent scheduled groups; review the new delivery cadence and verify production limits independently.
- Added local Wrangler HTTP/cron smoke test using temporary D1 state, generated credentials and loopback only. CI passed the local request and cron smoke on e13df39.

## 8C security review

- Explicit optional console origin, database readiness check, direct channel mutator scope, current notification routing fence, stale-password session eviction fence and smaller incident automation batch. Source-based CSS adjustments for form widths and textareas.
- External review, production quotas and actual visual verification are still release gates. Use Cloudflare edge rate limits for public pages, sign-in and invalid API credentials. Use a separate operator-managed probe and restricted egress. No unrestricted tenant target execution.

Final 8C verification: 317/317 source tests, locked install, zero npm-reported vulnerabilities, strict typecheck, Worker dry-run, 13 local migrations, local HTTP/cron smoke and sampled Chromium audit passed at f2979f5. Browser installation initially failed on Ubuntu 26.04; temporary run used Ubuntu 24.04. Browser regression fix retained; temporary browser-only changes removed. Full production review and remaining parity backlog remain open.

9A: Apply migration 0014; verify configured account mail and real browser verification/reset before requiring verification in production. The new account mail queue is bounded; remeasure communications cron limits. No live account email sent by development tests.

9A CI at 318c20b: 325/325 source tests, locked audit, strict typecheck, bundle, 14 disposable local D1 migrations and existing runtime smoke passed ([run 48762310809](https://github.com/mtcxdev/statuskit/actions/runs/48762310809)). Live identity mail and actual browser verification/reset remain open.

9B-1: Apply 0015 and verify TOTP enrollment, login/replay, recovery, disabling and password reset using a real browser/authenticator. Back up the independent encryption key securely. No production credentials used.

9B-1: CI run 48764132741 at 9011f16 passed 332/332 tests, strict typecheck, dependency audit, bundle, 15 local D1 migrations and existing local Worker smoke. Actual TOTP browser/authenticator flows still require verification.

9B-2: Apply 0016, verify actual browser OAuth callback and provider integration, check optional enrollment policy and inspect guided deployment configuration against an isolated staging account. The setup script must not be exercised against a real deployment by CI. Preserve existing peppers and encryption keys, review saved configuration and back up database before applying migrations.

9B-2 verification: [CI run 48766878151](https://github.com/mtcxdev/statuskit/actions/runs/48766878151) at `0d2d18f` passed 340/340 source tests (332 previous plus eight OAuth, optional-policy and setup tests), strict TypeScript, locked dependency audit (zero reported vulnerabilities), dry-run Worker bundle, all 16 local D1 migrations, existing local HTTP/cron smoke and environment placeholder generation. Tests use mocked GitHub responses, SQLite/simulated D1 and temporary environment files. A live OAuth callback, full interactive terminal interview and actual remote deployment have not been verified. No production migrations, deployments or provider calls were made.

10A verification: [CI run 48769423205](https://github.com/mtcxdev/statuskit/actions/runs/48769423205) at `80cc284` passed 343/343 source tests (340 previous plus three latency-policy tests), strict TypeScript, locked dependency audit (zero reported vulnerabilities), Worker dry-run bundle, all 17 local D1 migrations, existing local HTTP/cron smoke and environment generation. Slow-specific tests used SQLite and deterministic observations; new UI and actual slow remote responses have not been tested in a browser or production. No deployment.

10B verification: [CI run 48772410133](https://github.com/mtcxdev/statuskit/actions/runs/48772410133) at `0f87f3f` passed 348/348 source tests (343 previous plus five HTTP-profile tests), strict TypeScript, locked dependency audit (zero reported vulnerabilities), Worker dry-run bundling, all 17 local D1 migrations, existing local HTTP/cron smoke and environment placeholder generation. Profile tests used mocked network responses and SQLite/simulated bindings; actual credentialed endpoints, terminal interview, remote secret size constraints and deployment remain unverified. No production changes.

10C-1 initial verification: [CI run 48773477112](https://github.com/mtcxdev/statuskit/actions/runs/48773477112) at `11965b2` passed 355/355 source tests (348 previous plus seven DNS-policy tests), strict TypeScript, locked dependency audit (zero reported vulnerabilities), Worker dry-run bundle, all 18 local D1 migrations, existing local HTTP/cron smoke and environment placeholder generation. DNS tests used mocked resolver replies and SQLite/simulated bindings. Subsequent validation tightening rejects non-string match modes; see latest CI. Live resolver and browser verification remain outstanding. No production changes.

10C-2: apply 0019, verify approved MCP servers against actual legacy and modern protocol implementations, review baseline before adoption, test pagination and session cleanup. Production and browser verification pending.

10C-2 verification: [CI run 48774681108](https://github.com/mtcxdev/statuskit/actions/runs/48774681108) at `f13642b` passed 364/364 source tests (355 previous plus nine MCP policy/inventory/persistence tests), strict TypeScript, locked dependency audit (zero reported vulnerabilities), Worker dry-run bundle, all 19 disposable local D1 migrations, existing local HTTP/cron smoke and environment placeholder generation. MCP tests use mocked legacy/modern provider responses, WebCrypto and SQLite/simulated bindings. Real server interoperability, browser policy editing, actual remote auth and production review remain unverified. No deployment.

## 12A fast-track application hardening

Source review found that subscriber management and preference forms had reintroduced the no-referrer policy previously shown to break browser form Origin headers. Use strict-origin consistently on these routes, including the preference form's meta policy, without relaxing same-origin CSRF. Corrected subscriber-directory scope switching, added an explicit suppressed-subscriber filter, extended readiness schema checks and synchronized the blank local environment example with receipt configuration. Responsive and accessibility refinements include skip navigation, theme pressed state, wrapping long labels/values, mobile navigation layout, checkbox/radio sizing and public form focus/touch spacing.

The existing actual-runtime smoke script now exercises signup with a component choice, confirmation, preference edits, cross-origin rejection, a real viewer invitation and authorization boundary, administrator removal and token revocation. It uses generated dummy credentials and creates subscribers only after scheduled communications checks; it does not intentionally call a live mail provider. Source tests are separate from actual-runtime CI. The sandbox shut down during attempted Chromium installation, so comprehensive browser/keyboard/device verification is still open. No permanent browser test harness or screenshot artifacts were added.

Release sequence: finish runtime CI, actual browser audit and security/capacity review together; then isolated staging and release-blocking fixes. Defer nonessential phase 13–15 expansion until core preview readiness. No production deployment or merge approved.

## 12B combined compatibility/security/capacity review (initial batch)

- 12A hosted CI at d12ae64 passed 409 source tests, locked audit, typecheck, Worker dry-run, 29 D1 migrations and expanded actual-runtime subscriber/role smoke ([run 48798632933](https://github.com/mtcxdev/statuskit/actions/runs/48798632933)).
- Public badge, feeds and calendar now read only the necessary sections. Full status retains 90-day history; invalid methods reject before history queries. Local synthetic SQLite benchmark with 50 components and 108,000 hourly rows, eight calls per mode (middle sorted sample, rounded): full 87.26 ms/6 statements, badge 0.35 ms/3, feed 0.03 ms/2, calendar 0.09 ms/3. These are publicPage data-loading measurements, not network latency, actual D1 billing or production throughput; feed announcement read is additional. A full public page still scans retained hourly data; edge request limits and production read/CPU measurement remain required.
- Runtime rejects overlapping console/public host maps; setup validates the same hostname/slug grammar and rejects invalid or inaccessible status-mail origins. With explicit CONSOLE_ORIGIN, STATUS_ORIGIN must equal it; mapped hosts cannot be canonical subscriber link hosts. Existing installations with incompatible configuration must correct it before email is enabled.
- Reviewed scheduler leases, bounded inputs, manual redirect behavior, allowlist enforcement and probe authentication. No claim of independent security audit or DNS/IP pinning. Maintain operator-controlled allowlists, restricted probe egress and edge abuse controls.
- A temporary hosted Chromium audit was added for the existing local Worker smoke, with 13 routes across four widths and both themes, actual browser login/preference submission and keyboard focus checks. Results pending. Remove the temporary job, script and hook once findings are resolved; no artifact upload or permanent browser dependencies.
- Remaining release gates: hosted browser findings, populated D1 upgrade and staging validation, live dummy provider/OAuth/TOTP/push/receipt checks, actual Cloudflare quota/CPU/queue measurements and final owner-approved release. No production changes.

12B browser/upgrade follow-up: ordinary CI at 4f1f5dd passed 412 tests and actual-runtime smoke; temporary browser job ran all 104 combinations and browser login, preferences and keyboard checks. It failed only for page-level overflow in the status builder at 320 and 390 px in both themes (509 px content). Bounded nested grid tracks/details and retained table-local horizontal scrolling; re-run hosted audit before removing its harness. Added a populated migration 0024→0029 regression covering existing confirmed recipients, targeted and global announcements, queued and sent mail, historical defaults, preference revocation and suppression. SQLite upgrade test passed; remote D1 upgrade and production staging are still unverified.

## 12C preview candidate handoff

- [x] Hosted source tests, typecheck, dependency audit, bundle, 29 local D1 migrations and expanded local Worker smoke passed at 31c13e5 ([run 48801676724](https://github.com/mtcxdev/statuskit/actions/runs/48801676724)).
- [x] Temporary Chromium job passed all 104 page/theme/viewport combinations (13 routes, 320/390/768/1440 px, light/dark), real browser login and preference submission, skip-link focus and theme toggle. This is a targeted functional/layout audit, not full WCAG certification, physical-device testing or PWA notification verification.
- [x] Remove temporary browser harness and workflow job; retain source and actual-runtime smoke coverage. No permanent browser packages or screenshots.
- [x] Populated SQLite upgrades passed, including subscriber/incident/mail history. Remote D1 backup/restore and migration remain untested.
- [x] Consolidate setup/readme/changelog and add read-only configuration preflight. See staging.md for exact staging sequence, capacity bounds, integration matrix and rollback requirements.
- [ ] Owner supplies or configures an isolated staging Worker, D1 and HTTPS origin with independent credentials. Verify remote readiness, cron, quota/capacity and enabled integrations; independent security review remains open.
- [ ] Owner approves merge/tag/preview release after reviewing staging results and accepted residual risks.

No production or staging resources were created or changed. Code-level preview preparation is complete subject to final CI; operational gates remain deliberately open. No additional expansion required before the gated preview.

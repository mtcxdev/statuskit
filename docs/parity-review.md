# OpenUptime parity and security review

Reference: [OpenUptime repository README](https://github.com/mtcxdev/openuptime/blob/main/README.md), inspected read-only on 2026-12-11. This is a code/documentation comparison, not a live benchmark or independent penetration test. No upstream files were changed.

| Area | StatusKit preview | Remaining parity work |
|---|---|---|
| Monitoring types | 13 types including TLS via trusted external probe | operator-approved methods/headers/auth/body profiles implemented in 10B; slow-response threshold implemented in 10A; richer DNS and MCP schema drift, regional HTTP |
| Incident management | threshold lifecycle, ack, assignment, notes, postmortem, one-off maintenance and dependency suppression | recurring maintenance, richer dependencies and escalation/on-call |
| Public pages | multiple branded pages, mapped domains, feeds, SVG badge, calendar, subscriber confirmation, manual announcements | automatic incident subscriber mail, embeds/access controls, richer page/incident CRUD and subscriber administration |
| Alerts | 11 destination kinds, retry queues, quiet hours, reminders, escalation, generic session-bound browser push | native APNs, Cloudflare mail, signed Lark, persistent encrypted push, actual provider verification |
| Identity | gated password accounts, workspace roles, private invitation codes, password/session management | optional verified-email gate and verified-address recovery implemented in 9A; TOTP and single-use recovery codes implemented in 9B-1; linked-account GitHub OAuth implemented in 9B-2 (no auto-registration); project-specific grants and account data portability pending |
| API/MCP | project bearer API, legacy stateless MCP, create-only portable config | OAuth, modern MCP, richer tools for incidents/status pages, config reconciliation |
| Deployment | Cloudflare D1 Worker, optional Node probe | complete Docker deployment, Postgres compatibility, production scaling/load measurements |
| Beyond baseline | bounded HTTP workflows and JSON assertions, observed-check SLO and budget alerts, LogStream/GitHub integrations, selected audit history | deeper validation, actor attribution, historical objective versions, live integration verification |

## Security boundaries

- Operator-approved targets are a trust boundary, not DNS/IP pinning. Never offer arbitrary untrusted targets as a shared hosted service; verify DNS ownership, probe network isolation and egress policy.
- Browser mutations require same-origin POST and a valid session. API/MCP uses expiring project keys. Revocation blocks future requests, not every in-flight operation.
- Public status data is deliberately selected and projected; aliases and public descriptions are operator-provided. Publication can disclose preexisting check history. Do not use private names as public aliases.
- Configure the canonical console origin and explicit public domain map. Disable unused workers.dev access if appropriate. Keep stable secrets separate from source, back up D1, and use distinct staging secrets.
- Actual Cloudflare limits require measurement: hourly-rollup reads may be expensive for many public components, background delivery has bounded throughput, public routes and invalid credentials need edge abuse controls. No uptime claim based on missing observations.
- Dependency audit checks known advisories only. Readiness checks schema access and does not establish overall service health. Independent penetration, load, browser and provider validation remain required.

The core checkpoints delivered a working preview, not the complete original feature list. Do not advertise full parity or tag a production release until gaps and risks are explicitly accepted.

## Sampled browser validation

Chromium on Ubuntu 24.04 (CI run 48759520233) confirmed actual form login after the referrer-policy fix and rendered the desktop overview, tablet monitor list, mobile dark settings and mobile public status page. All sampled viewport widths matched document scroll width. Screenshots were inspected; temporary browser harness removed. This does not establish exhaustive responsive, accessibility or installation coverage.

10C-1 implements nine DNS record types, owner-scoped answer validation, expected value assertions and optional resolver AD checking. Custom resolvers, TTL policy, independent DNSSEC validation and MCP schema drift remain pending.

10C-2 implements MCP required capabilities and structural baseline drift (legacy tool schemas and modern/legacy capabilities), not full client/protocol parity. Remote authorization, modern tool inventory and live server verification remain pending.

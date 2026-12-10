# StatusKit implementation roadmap

The baseline is the open-source features documented in [OpenUptime](https://github.com/mtcxdev/openuptime). No changes to that repository.

| Checkpoint | Scope | Status |
| --- | --- | --- |
| 1 | D1 foundation, accounts, workspace/project model, role enforcement, onboarding, draft monitors, dashboard shell | Implemented, runtime review pending |
| 2 | Scheduler, atomic leases, check state, HTTP/DNS/heartbeat, history and rollups; then TCP/WebSocket/database/RPC/domain/MCP adapters, TLS and regional probes | Initial 13 adapter types implemented (six via trusted probe), D1 leases, raw history, hourly rollups and configured regional quorum; MCP schema drift, unrestricted target safety, HTTP regional checks and scaling pending |
| 3 | Automated incidents, acknowledgements, assignment, postmortems, maintenance, dependency suppression, notification adapters/retries/escalation | Partial: automatic lifecycle, acknowledgement, notes/postmortems, policies, maintenance, single-level dependencies and webhook/Slack/Discord retry queue; assignment, single-tier escalation, reminders, quiet hours, per-monitor routing and nine initial notification adapters implemented; APNs, signed Lark, native email, richer escalation and live validation pending |
| 4 | Monitor details, latency/availability charts, responsive dashboard, search, full CRUD, team invites and account security | Partial: rollup-based overview and detail charts, search/filter/pagination, paused/draft configuration editing, scope renaming; workspace invites/member roles, password changes and session revocation, UTC date/time inputs implemented; email verification/recovery/OAuth/TOTP, remaining CRUD and visual audit pending |
| 5 | Public status page templates, branding, custom domains, subscriber confirmation/unsubscribe, RSS/Atom, calendar, JSON, badges and embeds | Partial: multiple opt-in pages, grouping, two templates, themes, retained history, generic incidents, maintenance, public JSON/RSS/Atom and SVG badge; subscriber workflows, custom domains, calendar and manual incident updates pending |
| 6 | Scoped REST API keys, MCP OAuth and tools, import preview/export, configuration as code | Planned |
| 7 | Advanced response assertions, bounded multi-step checks, SLO/error budgets, LogStream, Web Push, GitHub issue integration, audit logs | Planned |
| 8 | Production runtime, load, SSRF, permission, migration and visual review; setup docs and release | Planned |

Notification baseline: Slack, Discord, Teams, Telegram, Lark/Feishu, ntfy, PagerDuty, webhook, email and APNs (requires separate client credentials). No claim that all these are currently available. TLS certificate metadata and regional checks require compatible external probes when not exposed by Workers. Public-target network protections must be verified before enabling network execution. Missing observations are unknown, not uptime. Keep operational limits explicit, no paid feature gating. Docker deployment and alternative storage are future compatibility work.

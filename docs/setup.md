# Guided setup and deployment

Requirements: Node.js 24+, npm, a Cloudflare account with Wrangler authenticated, an existing D1 database. For a new database, run `npx wrangler d1 create statuskit` and copy its database ID. For an existing installation, use the original database and keep the original secrets; back up D1 and your configuration before changing anything.

```sh
npm ci
npx wrangler login
npm run deploy
```

The wizard creates missing placeholders before asking questions. It asks for the Worker name, D1 name and ID, stable authentication pepper, registration choice and HTTPS console origin, then optional email, TOTP, GitHub, monitoring, external probes, notification channels, status domains, subscriber email and Web Push. No actual provider credentials are needed for features you skip. Secret input is masked. Locally generated credentials are offered when you explicitly confirm a new key; they are saved rather than printed. Do not generate a replacement pepper or encryption key for an existing installation. Enter keeps saved values. The final review shows flags, destination and secret names, not secret values. Saving configuration is separate from consenting to remote migration/deployment. If you decline either deployment or migration confirmation, no remote change is made. If a migration succeeds but deployment subsequently fails, the database is already migrated; review output and recover from a tested backup if necessary.

## Commands

| Command | Effect |
|---|---|
| npm run build | Generate missing placeholders, typecheck and create a local dry-run bundle in dist; no remote action |
| npm run preflight | Read-only validation of saved .env.statuskit; shows destination and feature flags, never secret values; no remote action |
| npm run setup | Interactive deployment configuration only; no migration or deployment |
| npm run deploy | Interactive configuration, explicit confirmation, local typecheck/dry-run, remote D1 migration and Wrangler deployment |
| npm run dev | Run local Worker using manually configured .dev.vars |

The generated `.env.statuskit` holds deployment settings and secrets. `.dev.vars` is a separate local-development template; production secrets are not copied into it. Both are ignored by Git, along with generated `.wrangler.statuskit.json`. Build appends missing keys without replacing existing values. Setup rewrites the configuration after explicit save; it retains saved values unless the operator changes them. Back these files up privately; on Unix new files are mode 0600. Windows permissions depend on the account and filesystem. Do not share the file, add it to Git, or paste secrets into support conversations. Wrangler receives secrets through a temporary permission-restricted JSON file with cleanup after the command; secrets are not public configuration variables or CLI arguments. Never run the deploy command in CI without an explicit deployment plan. A terminal is required for setup/deploy.

## Optional policies

- Registration: choose open (default for fresh guided installations), restricted (private code), or closed (no new accounts). Existing deployments without an explicit SIGNUP_MODE keep the legacy SIGNUP_ENABLED/SIGNUP_CODE behavior. Explicit mode overrides the legacy flag. Open registration allows anyone who can reach the console to create an account; restrict access or close registration for private installations.
- Email verification/recovery: opt-in with Resend sender/key and token secret. Requiring verification is a separate switch. Existing accounts are not marked verified automatically.
- TOTP: choose whether new enrollment is offered; choose separately whether enrollment is mandatory. Defaults are nonmandatory. Existing enrolled accounts remain protected when new enrollment is disabled. Do not remove or rotate their encryption key. If enrollment is mandatory, users must enroll before workspace access; protected accounts cannot disable TOTP while required.
- GitHub: opt-in, existing accounts only. Configure an OAuth App at https://github.com/settings/developers with exact console callback URL /auth/github/callback. Connect from Settings using password and existing second factor. No automatic email matching or signup.
- Monitor execution and alert processing: initially disabled. Enter approved targets and provider mappings only when enabling. Use reviewed owned endpoints. Push needs global notification processing; no arbitrary external targets are accepted.

## Environment variables

All current Worker variables and deployment identifiers are generated. `AUTH_PEPPER` is required; use at least 32 characters. `SIGNUP_CODE` is required only when gated registration is on. Optional credentials are requested only for enabled features. See the generated file and README for each feature's settings. Use exact HTTPS origin with no trailing slash, and never map the console hostname as a public status hostname. Guided setup uses the canonical console origin for status subscriber links automatically. Validate saved configuration with npm run preflight before deployment. The check does not prove remote bindings or provider credentials work.

For existing installations, restore the previous configuration and secrets before running setup. The wizard does not retrieve hidden Cloudflare secrets or discover remote variable values; review the target and every flag before deploying. It does not automatically create a D1 database, DNS records, GitHub OAuth App or Resend domain. Existing nonempty local credentials are preserved by default, not guaranteed to match a remote deployment. Blank optional secrets are not uploaded. Keep old credentials needed by existing accounts. Provider verification, production capacity and full live deployment remain operator responsibilities.

Optional advanced HTTP: when scheduled monitoring is enabled, choose whether to configure request profiles. The wizard prompts for masked JSON in `HTTP_REQUEST_PROFILES`. Build creates the missing secret placeholder automatically. Profiles are scoped to project ID, exact URL and method; see [advanced monitoring](advanced.md). Skipping the feature writes an empty object to disable existing profiles (review affected monitors before changing this setting).

### Optional status email delivery receipts

When guided setup asks whether to enable signed Resend delivery receipt webhooks, choose No unless you have configured a Resend webhook. Use the canonical console HTTPS origin + `/api/status-mail/receipts` as its URL (not an isolated public status host). Subscribe to email.delivered, email.delivery_delayed, email.failed, email.bounced, email.suppressed and email.complained. Copy its whsec_ signing secret into the hidden prompt. The generated configuration sets STATUS_RECEIPTS_ENABLED and the secret bundle includes STATUS_WEBHOOK_SECRET; no signing secret belongs in public Wrangler vars. The option defaults to false and can be disabled without removing existing receipt history or suppression state. Test with a separate staging account and approved recipients.

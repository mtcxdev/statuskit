# Developer API v1

Base URL: your StatusKit console origin. Send `Authorization: Bearer <key>` on every request. Create keys in Settings for the selected project; save the token once. Use environment variables or a secret manager, never source control. Custom public-status hosts do not expose the developer API. HTTPS required in production.

## Permissions

`read`: project, monitors, history, hourly aggregates, incidents. `manage`: all reads plus draft creation, paused/draft editing, activation, pause, and draft deletion. Keys cannot administer users, alerts, public pages or other keys. No workspace/project parameter changes the key's scope. Keys expire in 1–90 days, are revocable and tied to the creator's continuing admin/owner authority. Password changes revoke keys. Up to 60 requests per fixed minute per key; 429 includes Retry-After: 60. Apply edge abuse controls for invalid-token requests. JSON request bodies limited to 8192 bytes.

| Method | Path | Purpose |
|---|---|---|
| GET | /api/v1/project | Key project and scope |
| GET | /api/v1/monitors | Search q, state, page; 20 rows per page |
| POST | /api/v1/monitors | Create draft |
| GET | /api/v1/monitors/:id | Monitor detail |
| PATCH | /api/v1/monitors/:id | Edit name, interval_seconds, timeout_ms (paused/draft only) |
| DELETE | /api/v1/monitors/:id | Delete draft |
| POST | /api/v1/monitors/:id/activate | Activate approved monitor, optional keyword |
| POST | /api/v1/monitors/:id/pause | Pause active monitor |
| GET | /api/v1/monitors/:id/checks | Latest 100 observations |
| GET | /api/v1/monitors/:id/hourly?days=7 | Hourly rollups, days 1/7/30/90 |
| GET | /api/v1/incidents | Latest 100 incidents |

Create draft with JSON: `{"name":"Production API","type":"http","target":"https://example.com/health","interval_seconds":60,"timeout_ms":10000}`. Returns 201 with id and state. Use only endpoints you own or are authorized to monitor. Activation requires existing operator configuration; POST an empty JSON object or an optional case-sensitive HTTP keyword. Heartbeat activation returns a one-time heartbeat_token, store securely. Pausing revokes it. Editing type/target is prohibited. No arbitrary request headers or credentials are accepted. Creation is not idempotent; inspect existing monitors before retrying ambiguous requests.

Example:

```sh
curl -H "Authorization: Bearer $STATUSKIT_KEY" "$STATUSKIT_URL/api/v1/monitors"
curl -X POST -H "Authorization: Bearer $STATUSKIT_KEY" -H "Content-Type: application/json" -d '{"name":"API","type":"http","target":"https://example.com/health"}' "$STATUSKIT_URL/api/v1/monitors"
```

Errors return JSON with error.code (401 unauthorized, 403 insufficient scope, 404 unknown or out-of-project resource, 409 state/configuration conflict, 429 rate limit, 503 service unavailable). Responses are no-store. Historical metrics represent observed checks, not time-weighted availability. This initial API does not support OAuth, CORS or automatic retries.

## Configuration as code

GET /api/v1/config?page=1 exports up to 20 monitors (pages 1–5). POST /api/v1/config/preview and POST /api/v1/config/import require manage scope and the version 1 JSON document below. Preview returns `changes` (create/unchanged/conflict) and `can_apply`; apply returns created/unchanged counts. No writes occur during preview. Import is create-only, with stable project-local keys, and rejects conflicts without partially creating monitors in that request. Existing monitors are not edited or deleted. Only draft settings are imported; activate separately. Split batches to <=20 entries and <=8192 bytes. Exported targets may be private; review before checking into source control. Configuration does not include alerts, credentials, incident policies, keywords or historical data.

```json
{
  "version": 1,
  "monitors": [
    {
      "key": "production-api",
      "name": "Production API",
      "type": "http",
      "target": "https://example.com/health",
      "interval_seconds": 60,
      "timeout_ms": 10000
    }
  ]
}
```

```sh
curl -H "Authorization: Bearer $STATUSKIT_KEY" "$STATUSKIT_URL/api/v1/config?page=1"
curl -X POST -H "Authorization: Bearer $STATUSKIT_KEY" -H 'Content-Type: application/json' --data-binary @monitors.json "$STATUSKIT_URL/api/v1/config/preview"
curl -X POST -H "Authorization: Bearer $STATUSKIT_KEY" -H 'Content-Type: application/json' --data-binary @monitors.json "$STATUSKIT_URL/api/v1/config/import"
```

## Advanced HTTP checks and objectives

GET /api/v1/monitors/:id/http-plan reads the configured plan for an HTTP monitor. POST to the same path with `{ "plan": [...] }` (manage scope; paused/draft only). GET /api/v1/monitors/:id/slo returns the observed-check objective report or null. POST with `{ "target_bps": 9900 }` or null to disable. See [advanced monitoring](advanced.md). Config import/export does not include workflows or objectives yet.

## Audit and objective alerts

GET /api/v1/audit returns up to 100 selected project-only audit events to a valid project key. Records do not include actor attribution or secret values. POST /api/v1/monitors/:id/slo-alerts with `{"enabled":1}` or `{"enabled":0}` requires manage scope and enables or disables objective notifications. Objective reports and alerts are not time-weighted SLA availability.

### Slow response policy

`GET /api/v1/monitors/:id/slow` returns `{ "slow_ms": null }` or the configured threshold for an HTTP monitor. `POST` with `{ "slow_ms": 500 }` sets a threshold (minimum 100 ms, strictly below timeout), and `null` disables it. Requires manage scope and a paused or draft HTTP monitor. Successful checks above the threshold retain `status: up` in observations with `code: slow_response`; monitor state becomes `degraded`. This counts toward the incident failure streak, but remains a successful availability observation. Fast successes are required for recovery.

### HTTP request profile aliases

The existing HTTP plan endpoint accepts optional `profile` on a step. The alias selects an operator-managed `HTTP_REQUEST_PROFILES` secret entry bound to the project, exact approved URL and method. GET/HEAD without profiles remain compatible. OPTIONS/POST/PUT/PATCH/DELETE require profiles. Direct header and body fields in workflow JSON are rejected. Secret profile contents are never included in the API response. See docs/advanced.md for setup and restrictions.

### DNS record policy

GET `/api/v1/monitors/:id/dns` returns `{ "policy": { "type": "A", "expected": [], "match": "all", "require_ad": false } }`. POST with the same shape requires manage scope, an inactive DNS monitor and a valid policy. Nine record types, at most eight expected values, `all` or `any`, optional resolver AD requirement. See advanced monitoring for normalization and response semantics.

### MCP monitor policy

GET `/api/v1/monitors/:id/mcp-policy` returns `{ "policy": { "mode": "reachability", "required": [], "baseline": null }, "observed": null, "observed_at": null }`. POST with `{ "policy": { "mode": "capabilities", "required": ["tools"], "baseline": null } }` requires manage scope and draft/paused MCP monitor. Modes are reachability, capabilities and tools (legacy only). Baseline is null or a 64-character lowercase SHA-256 hex digest. Use the last complete observation digest only after independent review; no automatic acceptance. Changing modes clears the observation. See docs/advanced.md.

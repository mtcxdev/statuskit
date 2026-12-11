# Advanced monitoring

Configure a paused or draft HTTP monitor on its detail page or via the REST API. Example:

```json
[
  {
    "url": "https://example.com/health",
    "method": "GET",
    "statuses": [200],
    "assertions": [
      {"kind":"header","name":"content-type","value":"application/json"},
      {"kind":"json_equals","path":"/status","value":"ok"},
      {"kind":"json_type","path":"/services","value":"array"},
      {"kind":"json_exists","path":"/version"}
    ]
  },
  {
    "url": "https://example.com/ready",
    "method": "HEAD",
    "statuses": [200,204],
    "assertions": []
  }
]
```

Both exact URLs must be operator-approved; the first must match the monitor target. Header equality is exact (including media-type parameters); supported names are content-type, cache-control, content-language and x-* headers. Text assertions use case-sensitive contains/not_contains. JSON assertions use RFC 6901-style pointers, including the empty root pointer, escaped keys and array indices, with a maximum 16 path segments. Equality supports JSON scalar values only; type assertions check object/array/string/number/boolean/null. JSON must parse, but no full schema validator is supplied. HEAD permits only header assertions. The whole workflow has one timeout; any failure stops remaining steps. No response contents are persisted. Workflow result codes include the failed step for assertion/status failures. Network errors and body limits retain existing generic codes.

## Error budgets

Observed-check SLO target 9900 represents 99%. For 990 successes and 10 failures, observed success is 99%, allowed failures 10, remaining budget 0 and breach false. For 989 successes and 11 failures, remaining is -1 and breach true. Unknown observations are shown separately. Calculations use completed hourly buckets within the previous 30 days and after the objective was set, not elapsed downtime or expected checks. A newly configured objective may have no data until a complete hour passes. Missing coverage and maintenance observations are not adjusted by an estimated schedule. No SLO breach notifications yet. Preserve the same objective to retain its current evaluation start.

## Bounded JSON Schema assertion

Example: `{"kind":"json_schema","path":"","schema":{"type":"object","required":["ok"],"properties":{"ok":{"const":true},"items":{"type":"array","items":{"type":"integer"},"maxItems":100}},"additionalProperties":false}}`. Explicit root pointer `""` validates the entire parsed response. A missing pointer, invalid JSON or nonmatching instance fails the check; schema failure produces `step_N_schema_mismatch`. Supported subset: boolean schemas; type or type union; properties/required/additionalProperties; items; min/max Items, Length, Properties; minimum/maximum/exclusiveMinimum/exclusiveMaximum; scalar enum/const. Type-specific keywords apply only to matching instance types, as in JSON Schema 2020-12. String length counts Unicode code points. Unknown keywords, references, regex, format, compositions and object/array enum or const values are rejected. Schema depth ≤8, nodes ≤100, validation ≤20,000 visits, existing workflow and response limits apply. Not a complete implementation of JSON Schema.

## Slow response policy

Optional threshold for HTTP monitors and workflows. Successful observations above the configured threshold report degraded health and count toward the incident failure streak, while remaining successful for availability. Equality is not slow. Unknown or failed checks keep their original outcome. The threshold must be less than the timeout; only paused or draft HTTP monitors can change it. No separate historical degraded-count series or latency SLO yet.

## Operator-managed HTTP request profiles

Set the optional Worker secret `HTTP_REQUEST_PROFILES` via the interactive setup or Wrangler secret management. Example (fictional project ID and token):

```json
{"health":{"project_id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","url":"https://example.com/health","method":"POST","headers":{"authorization":"Bearer REPLACE_WITH_TEST_TOKEN","content-type":"application/json","x-monitor-purpose":"health"},"body":"{\"probe\":true}"}}
```

In the monitor workflow, use only the alias: `{"url":"https://example.com/health","method":"POST","profile":"health","statuses":[200],"assertions":[]}`. GET/HEAD may run without a profile; OPTIONS, POST, PUT, PATCH and DELETE require an exact matching profile. The profile fixes project, canonical allowlisted URL, method, headers and optional body; there is no user substitution, interpolation or arbitrary secret reference. GET/HEAD/OPTIONS cannot have bodies. Headers limited to accept, accept-language, content-type, authorization, x-api-key, x-request-id, x-monitor-purpose, x-client-id and x-client-version; ASCII printable values up to 2048 characters, at most eight headers, body <=4096 UTF-8 bytes, at most 50 profiles in a 64 KiB secret. Basic, Bearer and API-key authentication use the appropriate fixed header. All profiles and URLs are checked before any step, at save, activation and execution. Unavailable profiles produce unknown, never unauthenticated fallback. No redirects or cross-step credential propagation. Profiles are not returned through API or exported; aliases are visible to project members. Do not put secrets in assertions, URLs or names. Use a dedicated least-privilege health endpoint returning non-sensitive data: project editors can configure response assertions and observe results, so they are trusted to inspect endpoint behavior. Mutating methods can have side effects every scheduled check, including after a lease retry. Only explicitly approve idempotent synthetic test endpoints; do not use business transaction endpoints. Rotation/revocation is operator-managed by updating the Worker secret. No live requests were exercised by these tests.

## DNS record policy

DNS monitors support A, AAAA, CNAME, MX, TXT, NS, SOA, SRV and CAA. Default A presence is unchanged. Example policy: `{"type":"MX","expected":["10 mail.example.com."],"match":"all","require_ad":false}`. Empty expected array checks presence; all/any compares the expected subset (additional answers allowed). A/AAAA normalize addresses; CNAME/NS normalize case and trailing dots. Other types use exact DNS presentation strings. Require AD checks the trusted resolver flag, not independent DNSSEC verification. Only the fixed Cloudflare DoH endpoint is used. Pause before editing; no response records persisted.

## MCP schema baselines

Set policy `{"mode":"capabilities","required":["tools"],"baseline":null}` or mode `tools` for legacy schema inventory. Reachability is default and accepts neither required capabilities nor baseline. Tools mode sends `notifications/initialized` and paginated `tools/list` only, never `tools/call`; caps are three pages and 100 tools. Modern discovery supports capabilities only. SHA-256 uses sorted object keys and sorted tool names, retains array order, ignores tool descriptions and includes protocol/mode/capabilities plus tool input/output schemas. This is a structural fingerprint, not semantic schema equivalence. Review endpoint schema separately and explicitly copy last complete digest into baseline while paused. A digest alone does not show what changed. Baselines are never auto-updated; a new mode clears the observed digest. Generic outcome codes enter incident history, and latest observation timestamp indicates staleness. No raw inventory stored or remote OAuth support. See the MCP lifecycle documentation for protocol differences.

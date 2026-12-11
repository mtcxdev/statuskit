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

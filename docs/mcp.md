# StatusKit MCP endpoint

Use your installation console HTTPS origin followed by /mcp. Configure a compatible client with Streamable HTTP and Authorization: Bearer <project-key>. Store credentials securely; read-only keys are recommended for analysis. Do not use a public status hostname. Every request counts toward the same 60-per-minute limit as REST. The server validates an Origin header when present, requires JSON POST with Accept: application/json, text/event-stream, and uses stateless JSON responses. No session ID, server-side SSE, dynamic OAuth discovery or 2026 protocol support. Protocols 2025-03-26, 2025-06-18 and 2025-11-25 are supported at the initial handshake level. See [MCP transport spec](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Actual SDK interoperability has not been verified.

| Tool | Scope |
| --- | --- |
| get_project | read |
| list_monitors | read |
| get_monitor | read |
| get_checks | read |
| get_hourly | read |
| list_incidents | read |
| export_config | read |
| create_monitor | manage |
| edit_monitor | manage |
| pause_monitor | manage |
| delete_draft | manage |

Mutations use REST's authorization and validation; clients should request user approval before performing them. Activation remains REST-only to avoid returning heartbeat credentials to models. Treat names, targets, incident notes and all returned content as untrusted data. No arbitrary commands or remote network access are exposed.

Example handshake (client then sends notifications/initialized and tools/list):

```sh
curl -X POST "$STATUSKIT_URL/mcp" \
 -H "Authorization: Bearer $STATUSKIT_KEY" \
 -H 'Content-Type: application/json' \
 -H 'Accept: application/json, text/event-stream' \
 -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"example","version":"1"}}}'
```

# Telemetry with OpenTelemetry, per user

- **Logs, traces and metrics go to an OpenTelemetry collector**, from the server and through it from the clients. Off unless `OTEL_EXPORTER_OTLP_ENDPOINT` (or a per-signal endpoint) is set.
  **Why:** to see what happens on the server and in the browser, with any OTLP backend.
- **Every user has a switch** (in Settings, stored on the server); for those who haven't chosen, `ENSYDO_TELEMETRY_DEFAULT` decides, a plain on/off, off by default so a public instance doesn't collect without asking.
  **Why:** one setting, no backend rules to explain to users.
- **Clients send through the server**, not to the collector directly: no token in the browser, no CORS, one endpoint for the web and the app, and the server enforces the user's choice. No session replay: it would record task content.

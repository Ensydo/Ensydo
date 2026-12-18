-- Whether a user lets the instance collect telemetry (logs, traces, metrics) about their use.
-- null: they haven't chosen, the instance's TELEMETRY_DEFAULT applies. See docs/architecture.md.
alter table users add column telemetry boolean;

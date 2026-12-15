//! The log's lines: `log-format.ts`. Each one is logfmt, `level=warn msg="push failed: …"`, so
//! Grafana/Loki, Datadog and `docker logs | grep level=error` find the level (F5nus2pE);
//! `ENSYDO_LOG_FORMAT=text` keeps tracing's plain lines. Warnings and errors go to stderr, the
//! rest to stdout, as the TS console does.
//!
//! An event's other fields (`error = %err`) and its spans' follow `msg` as `key="…"`, quoted the
//! same way (TS's console lines have none).

use std::fmt;

use tracing::field::{Field, Visit};
use tracing::{Event, Level, Subscriber};
use tracing_subscriber::EnvFilter;
use tracing_subscriber::Layer as _;
use tracing_subscriber::filter::{FilterExt as _, filter_fn};
use tracing_subscriber::fmt::format::Writer;
use tracing_subscriber::fmt::writer::MakeWriterExt as _;
use tracing_subscriber::fmt::{FmtContext, FormatEvent, FormatFields, FormattedFields, MakeWriter};
use tracing_subscriber::layer::SubscriberExt as _;
use tracing_subscriber::registry::LookupSpan;

use crate::config::{Env, app_env};

/// A value as `JSON.stringify` writes a string: in quotes, with `"`, `\` and control characters
/// escaped, so a multi-line message stays on one line.
pub(crate) fn quoted(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| String::from("\"\""))
}

/// `logfmtLine`: one line, `level=… msg="…"`, then `fields` as `key="…"`.
#[must_use]
pub fn logfmt_line(level: &str, message: &str, fields: &[(&str, &str)]) -> String {
    let mut line = format!("level={level} msg={}", quoted(message));
    for (key, value) in fields {
        line.push(' ');
        line.push_str(key);
        line.push('=');
        line.push_str(&quoted(value));
    }
    line
}

/// The TS console's level names: `trace` and `debug` are `debug`.
fn level_name(level: Level) -> &'static str {
    match level {
        Level::ERROR => "error",
        Level::WARN => "warn",
        Level::INFO => "info",
        Level::DEBUG | Level::TRACE => "debug",
    }
}

/// Whether the plain lines are wanted (`ENSYDO_LOG_FORMAT=text`, exactly, as TS checks).
#[must_use]
pub fn is_text(raw: &Env) -> bool {
    app_env(raw).get("LOG_FORMAT").map(String::as_str) == Some("text")
}

/// An event's or a span's fields: the message apart, the rest in order.
#[derive(Default)]
pub(crate) struct Fields {
    pub(crate) message: Option<String>,
    rest: Vec<(&'static str, String)>,
}

impl Visit for Fields {
    fn record_str(&mut self, field: &Field, value: &str) {
        self.keep(field, value.to_owned());
    }

    fn record_debug(&mut self, field: &Field, value: &dyn fmt::Debug) {
        self.keep(field, format!("{value:?}"));
    }
}

impl Fields {
    fn keep(&mut self, field: &Field, value: String) {
        if field.name() == "message" {
            self.message = Some(value);
        } else {
            self.rest.push((field.name(), value));
        }
    }

    pub(crate) fn pairs(&self) -> Vec<(&str, &str)> {
        self.rest.iter().map(|(k, v)| (*k, v.as_str())).collect()
    }
}

/// The logfmt line's event formatter.
#[derive(Debug, Clone, Copy, Default)]
pub struct Logfmt;

impl<S, N> FormatEvent<S, N> for Logfmt
where
    S: Subscriber + for<'a> LookupSpan<'a>,
    N: for<'a> FormatFields<'a> + 'static,
{
    fn format_event(
        &self,
        ctx: &FmtContext<'_, S, N>,
        mut writer: Writer<'_>,
        event: &Event<'_>,
    ) -> fmt::Result {
        let mut fields = Fields::default();
        event.record(&mut fields);
        let line = logfmt_line(
            level_name(*event.metadata().level()),
            fields.message.as_deref().unwrap_or(""),
            &fields.pairs(),
        );
        writer.write_str(&line)?;
        if let Some(scope) = ctx.event_scope() {
            for span in scope.from_root() {
                let extensions = span.extensions();
                if let Some(formatted) = extensions.get::<FormattedFields<N>>()
                    && !formatted.is_empty()
                {
                    write!(writer, " {formatted}")?;
                }
            }
        }
        writeln!(writer)
    }
}

/// The spans' fields, as `key="…"` pairs.
#[derive(Debug, Clone, Copy, Default)]
pub struct LogfmtFields;

impl<'writer> FormatFields<'writer> for LogfmtFields {
    fn format_fields<R: tracing_subscriber::field::RecordFields>(
        &self,
        mut writer: Writer<'writer>,
        fields: R,
    ) -> fmt::Result {
        let mut collected = Fields::default();
        fields.record(&mut collected);
        let mut pairs = collected.pairs();
        if let Some(message) = collected.message.as_deref() {
            pairs.insert(0, ("msg", message));
        }
        let mut first = true;
        for (key, value) in pairs {
            if !first {
                writer.write_char(' ')?;
            }
            first = false;
            write!(writer, "{key}={}", quoted(value))?;
        }
        Ok(())
    }
}

/// `LOG` as a filter (`info` when unset or unreadable). One per layer that filters by it: the
/// log lines, and the log records sent to the collector (the same lines, as TS's console).
#[must_use]
pub fn env_filter() -> EnvFilter {
    EnvFilter::try_from_env("LOG").unwrap_or_else(|_| EnvFilter::new(DEFAULT_FILTER))
}

/// The filter without `LOG`: `info`, the OpenTelemetry SDK's own lines from `warn` (an export that
/// failed), as telemetry.ts' `diag` logger.
const DEFAULT_FILTER: &str =
    "info,opentelemetry=warn,opentelemetry_sdk=warn,opentelemetry_otlp=warn";

/// The process's subscriber: the log's lines (logfmt to `out` and `err`, or tracing's plain
/// ones with `text`), and with `otel` the server's own spans and log records for the collector
/// (otel.rs). The request spans otel.rs makes stay out of the lines.
pub fn subscriber<O, E>(
    filter: &dyn Fn() -> EnvFilter,
    out: O,
    err: E,
    text: bool,
    otel: Option<crate::otel::Layers>,
) -> Box<dyn Subscriber + Send + Sync>
where
    O: for<'a> MakeWriter<'a> + Send + Sync + 'static,
    E: for<'a> MakeWriter<'a> + Send + Sync + 'static,
{
    let lines = || filter().and(filter_fn(crate::otel::in_log_lines));
    let (spans, logs) = match otel {
        Some(layers) => {
            let (spans, logs) = layers.filtered(filter());
            (Some(spans), Some(logs))
        }
        None => (None, None),
    };
    // The spans' layer first: it's the one that's typed for the bare registry.
    let base = tracing_subscriber::registry().with(spans).with(logs);
    if text {
        // tracing's own format, all on stdout (as before the logfmt lines).
        drop(err);
        Box::new(
            base.with(
                tracing_subscriber::fmt::layer()
                    .with_writer(out)
                    .with_filter(lines()),
            ),
        )
    } else {
        Box::new(
            base.with(
                tracing_subscriber::fmt::layer()
                    .with_ansi(false)
                    .event_format(Logfmt)
                    .fmt_fields(LogfmtFields)
                    .with_writer(err.with_max_level(Level::WARN).or_else(out))
                    .with_filter(lines()),
            ),
        )
    }
}

/// The logfmt subscriber, filtered by `directives` (`LOG`'s syntax): warnings and errors to
/// `err`, the rest to `out`.
pub fn logfmt_subscriber<O, E>(
    directives: &str,
    out: O,
    err: E,
) -> Box<dyn Subscriber + Send + Sync>
where
    O: for<'a> MakeWriter<'a> + Send + Sync + 'static,
    E: for<'a> MakeWriter<'a> + Send + Sync + 'static,
{
    subscriber(&|| EnvFilter::new(directives), out, err, false, None)
}

/// `installLogFormat`: the process's log, logfmt unless `ENSYDO_LOG_FORMAT=text`; `LOG` filters
/// it (`info` when unset). With `otel`, the server's own spans and logs also go to the collector
/// (telemetry.ts' `startTelemetry`).
pub fn install(raw: &Env, otel: Option<crate::otel::Layers>) {
    let subscriber = subscriber(
        &env_filter,
        std::io::stdout,
        std::io::stderr,
        is_text(raw),
        otel,
    );
    // Only `main` installs one; a second would be the only reason this fails.
    let _ = tracing::subscriber::set_global_default(subscriber);
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;

    #[derive(Clone, Default)]
    struct Lines(Arc<Mutex<Vec<u8>>>);

    impl std::io::Write for Lines {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl<'a> MakeWriter<'a> for Lines {
        type Writer = Lines;

        fn make_writer(&'a self) -> Lines {
            self.clone()
        }
    }

    impl Lines {
        fn text(&self) -> String {
            String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
        }
    }

    /// The lines `f` logs, as log-format.test.ts' `capture`: `stdout: …` and `stderr: …`, in
    /// the order of each stream.
    fn capture(f: impl FnOnce()) -> (String, String) {
        let (out, err) = (Lines::default(), Lines::default());
        let subscriber = logfmt_subscriber("debug", out.clone(), err.clone());
        tracing::subscriber::with_default(subscriber, f);
        (out.text(), err.text())
    }

    #[test]
    fn gives_every_line_a_level_grafana_can_read() {
        let (out, err) = capture(|| {
            tracing::info!("server listening on http://0.0.0.0:8787");
            tracing::info!("reminder emails sent: {}", 2);
            tracing::warn!("push failed: {}", "gone");
            tracing::error!("boom");
        });
        assert_eq!(
            out,
            "level=info msg=\"server listening on http://0.0.0.0:8787\"\n\
             level=info msg=\"reminder emails sent: 2\"\n"
        );
        assert_eq!(
            err,
            "level=warn msg=\"push failed: gone\"\nlevel=error msg=\"boom\"\n"
        );
    }

    #[test]
    fn keeps_a_multi_line_message_on_one_line() {
        assert_eq!(
            logfmt_line("error", "a \"b\"\n  at c", &[]),
            "level=error msg=\"a \\\"b\\\"\\n  at c\""
        );
        // JSON.stringify's escapes: backslashes, tabs, other control characters.
        assert_eq!(
            logfmt_line("info", "a\\b\tc\u{1}", &[]),
            "level=info msg=\"a\\\\b\\tc\\u0001\""
        );
        let (out, _) = capture(|| tracing::debug!("a \"b\"\n  at c"));
        assert_eq!(out, "level=debug msg=\"a \\\"b\\\"\\n  at c\"\n");
    }

    #[test]
    fn fields_and_spans_follow_the_message() {
        let (_, err) = capture(|| {
            let span = tracing::info_span!("wake", provider = "fcm", count = 2);
            let _entered = span.enter();
            tracing::warn!(error = %"gone\nfor good", "calendar fetch failed");
        });
        assert_eq!(
            err,
            "level=warn msg=\"calendar fetch failed\" error=\"gone\\nfor good\" \
             provider=\"fcm\" count=\"2\"\n"
        );
        assert_eq!(
            logfmt_line("info", "x", &[("a", "1"), ("b", "two words")]),
            "level=info msg=\"x\" a=\"1\" b=\"two words\""
        );
    }

    #[test]
    fn keeps_the_plain_lines_with_log_format_text() {
        let env = |v: &str| Env::from([("ENSYDO_LOG_FORMAT".to_owned(), v.to_owned())]);
        assert!(is_text(&env("text")));
        assert!(!is_text(&env("logfmt")));
        assert!(!is_text(&env(" text")));
        assert!(!is_text(&Env::new()));
        // Only the prefixed name counts, as every app setting.
        assert!(!is_text(&Env::from([(
            "LOG_FORMAT".to_owned(),
            "text".to_owned()
        )])));
    }
}

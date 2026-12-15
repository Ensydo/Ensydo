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
use tracing_subscriber::fmt::format::Writer;
use tracing_subscriber::fmt::writer::MakeWriterExt as _;
use tracing_subscriber::fmt::{FmtContext, FormatEvent, FormatFields, FormattedFields, MakeWriter};
use tracing_subscriber::registry::LookupSpan;

use crate::config::{Env, app_env};

/// A value as `JSON.stringify` writes a string: in quotes, with `"`, `\` and control characters
/// escaped, so a multi-line message stays on one line.
fn quoted(value: &str) -> String {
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
struct Fields {
    message: Option<String>,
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

    fn pairs(&self) -> Vec<(&str, &str)> {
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

/// The logfmt subscriber: warnings and errors to `err`, the rest to `out`.
pub fn logfmt_subscriber<O, E>(filter: EnvFilter, out: O, err: E) -> impl Subscriber + Send + Sync
where
    O: for<'a> MakeWriter<'a> + Send + Sync + 'static,
    E: for<'a> MakeWriter<'a> + Send + Sync + 'static,
{
    tracing_subscriber::fmt::Subscriber::builder()
        .with_env_filter(filter)
        .with_ansi(false)
        .event_format(Logfmt)
        .fmt_fields(LogfmtFields)
        .with_writer(err.with_max_level(Level::WARN).or_else(out))
        .finish()
}

/// `installLogFormat`: the process's log, logfmt unless `ENSYDO_LOG_FORMAT=text`; `LOG` filters
/// it (`info` when unset).
pub fn install(raw: &Env) {
    let filter =
        EnvFilter::try_from_env("LOG").unwrap_or_else(|_| EnvFilter::new(Level::INFO.as_str()));
    if is_text(raw) {
        tracing_subscriber::fmt().with_env_filter(filter).init();
    } else {
        let subscriber = logfmt_subscriber(filter, std::io::stdout, std::io::stderr);
        // Only `main` installs one; a second would be the only reason this fails.
        let _ = tracing::subscriber::set_global_default(subscriber);
    }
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
        let subscriber = logfmt_subscriber(EnvFilter::new("debug"), out.clone(), err.clone());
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

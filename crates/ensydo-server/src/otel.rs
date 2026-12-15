//! The server's own traces, logs and metrics over OTLP/HTTP: telemetry.ts' `startTelemetry`
//! (the clients' telemetry, which the server only forwards, is telemetry.rs).
//!
//! - Spans: tracing's spans of this crate, through `tracing-opentelemetry`: a `SERVER` span per
//!   API request ([`trace_request`], `@hono/otel`'s `httpInstrumentationMiddleware`: named
//!   `METHOD /route/:pattern`, `url.full` and `http.route` without IDs, `user.id` once the
//!   session is known) and the `wake` spans (push/wake.rs).
//! - Logs: every log line (`LOG` filters them as it does stdout) as a log record in its
//!   request's trace, as telemetry.ts sends the console: the line as the body, emails and IDs
//!   taken out.
//! - Metrics: `http.server.request.duration`, `ensydo.sync.streams` and the trial's counts
//!   (`ensydo.trial.*`), every 60 s.
//!
//! Users who opted out (`identify`, [`honour_opt_out`]) leave no spans, logs or request
//! durations, not even of what their requests cause later (a trailing wake). A request only learns
//! whose it is after it started, so what ends during a request is held until the request ends
//! ([`TraceState`]). Each signal goes out only when it has an endpoint (config.rs
//! `otlp_endpoints_of`); OTLP as protobuf, on the outbound client.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use tokio::time::Instant;

use axum::extract::{MatchedPath, Request, State};
use axum::middleware::Next;
use axum::response::Response;
use ensydo_kernel::redact::{URL_ATTRIBUTES, redact_ids, telemetry_path};
use http::header;
use opentelemetry::logs::{AnyValue, LogRecord as _, Logger as _, LoggerProvider as _, Severity};
use opentelemetry::metrics::{Histogram, ObservableGauge};
use opentelemetry::propagation::TextMapPropagator as _;
use opentelemetry::trace::{SpanId, TraceContextExt as _, TraceId, TracerProvider as _};
use opentelemetry::{Context as OtelContext, InstrumentationScope, KeyValue, Value, global};
use opentelemetry_http::{Bytes, HeaderExtractor, HttpClient, HttpError};
use opentelemetry_otlp::{
    LogExporter, MetricExporter, Protocol, SpanExporter, WithExportConfig as _, WithHttpConfig as _,
};
use opentelemetry_sdk::Resource;
use opentelemetry_sdk::error::OTelSdkResult;
use opentelemetry_sdk::logs::{
    BatchLogProcessor, LogProcessor, SdkLogRecord, SdkLogger, SdkLoggerProvider,
};
use opentelemetry_sdk::metrics::{PeriodicReader, SdkMeterProvider};
use opentelemetry_sdk::propagation::TraceContextPropagator;
use opentelemetry_sdk::trace::{
    BatchSpanProcessor, SdkTracer, SdkTracerProvider, Span as SdkSpan, SpanData, SpanProcessor,
};
use tracing::field::Empty;
use tracing::{Instrument as _, Level, Metadata, Subscriber};
use tracing_opentelemetry::{OpenTelemetryLayer, OpenTelemetrySpanExt as _};
use tracing_subscriber::Layer;
use tracing_subscriber::filter::{EnvFilter, FilterExt as _, Filtered, filter_fn};
use tracing_subscriber::layer::Context;
use tracing_subscriber::registry::{LookupSpan, Registry};
use url::Url;
use uuid::Uuid;

use crate::config::TelemetryConfig;
use crate::feed::ChangeFeed;
use crate::log_format::{Fields, quoted};
use crate::outbound::{Body, Client, read_body};

/// The request spans' target: they stay out of the log lines (`in_log_lines`).
const REQUEST_TARGET: &str = "ensydo_server::otel::request";

/// How long the collector may take for one export (the JS exporters' default).
const EXPORT_TIMEOUT: Duration = Duration::from_secs(10);

/// How often metrics go out: `exportIntervalMillis: 60_000`.
const METRICS_INTERVAL: Duration = Duration::from_secs(60);

/// How long an opted-out trace is remembered after it was marked: what a request causes later
/// starts within this (a trailing wake goes out 30 s after it, wake.rs).
const OPTED_OUT_KEPT: Duration = Duration::from_secs(600);

/// `@hono/otel`'s request durations' buckets (seconds).
const DURATION_BUCKETS: [f64; 14] = [
    0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1.0, 2.5, 5.0, 7.5, 10.0,
];

/// Where one signal goes: its URL and the collector's headers (`OTEL_EXPORTER_OTLP_HEADERS`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    /// The full OTLP/HTTP URL (`…/v1/traces`).
    pub url: String,
    /// The headers every export carries (a configured `content-type` is left out: the exporter
    /// names its protocol).
    pub headers: BTreeMap<String, String>,
}

/// The headers as the exporters take them.
#[expect(
    clippy::disallowed_types,
    reason = "opentelemetry-otlp's with_headers takes a HashMap; its order doesn't matter"
)]
fn export_headers(headers: &BTreeMap<String, String>) -> HashMap<String, String> {
    headers.clone().into_iter().collect()
}

/// What the exporters are set up with, from the settings: `startTelemetry`'s `resource` and
/// `exporter(url)`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// `service.name` (`OTEL_SERVICE_NAME`, `ensydo` when unset)
    pub service_name: String,
    /// `service.version` (`ENSYDO_VERSION`, `dev` when unset)
    pub service_version: String,
    /// Spans, when they have an endpoint.
    pub traces: Option<Target>,
    /// Log records, when they have an endpoint.
    pub logs: Option<Target>,
    /// Metrics, when they have an endpoint.
    pub metrics: Option<Target>,
}

impl Plan {
    /// The plan for these settings.
    #[must_use]
    pub fn of(config: &TelemetryConfig, version: &str) -> Self {
        let headers: BTreeMap<String, String> = config
            .headers
            .iter()
            .filter(|(name, _)| !name.eq_ignore_ascii_case("content-type"))
            .map(|(name, value)| (name.clone(), value.clone()))
            .collect();
        let target = |url: &Option<String>| {
            url.as_ref().map(|url| Target {
                url: url.clone(),
                headers: headers.clone(),
            })
        };
        Self {
            service_name: config.service_name.clone(),
            service_version: version.to_owned(),
            traces: target(&config.endpoints.traces),
            logs: target(&config.endpoints.logs),
            metrics: target(&config.endpoints.metrics),
        }
    }

    /// The resource every signal carries.
    fn resource(&self) -> Resource {
        // Not `Resource::builder()`: its detectors read OTEL_RESOURCE_ATTRIBUTES and the like,
        // which the TS server's `resourceFromAttributes` doesn't.
        Resource::builder_empty()
            .with_attributes([
                KeyValue::new("service.name", self.service_name.clone()),
                KeyValue::new("service.version", self.service_version.clone()),
            ])
            .build()
    }
}

/// One startup line: which signals go where, host only (paths and tokens stay out of the log):
/// `describeTelemetry`.
#[must_use]
pub fn describe(config: &TelemetryConfig) -> String {
    let host = |url: &Option<String>| {
        url.as_deref().and_then(|u| Url::parse(u).ok()).map_or_else(
            || "off".to_owned(),
            |u| match (u.host_str(), u.port()) {
                (Some(host), Some(port)) => format!("{host}:{port}"),
                (Some(host), None) => host.to_owned(),
                (None, _) => String::new(),
            },
        )
    };
    let e = &config.endpoints;
    format!(
        "telemetry on ({}): traces={}, logs={}, metrics={}",
        config.service_name,
        host(&e.traces),
        host(&e.logs),
        host(&e.metrics)
    )
}

/// The OTLP exports' HTTP client: the outbound client (rustls, the system's CA certificates),
/// on the server's runtime. The SDK's batch processors export from threads of their own, so each
/// request is spawned onto the runtime and awaited from there.
#[derive(Debug, Clone)]
struct Exports {
    client: Client,
    runtime: tokio::runtime::Handle,
}

/// The collector's answer is read up to this (it's a status and a small message).
const ANSWER_MAX: usize = 64 * 1024;

impl HttpClient for Exports {
    fn send_bytes<'life0, 'async_trait>(
        &'life0 self,
        request: http::Request<Bytes>,
    ) -> Pin<Box<dyn Future<Output = Result<http::Response<Bytes>, HttpError>> + Send + 'async_trait>>
    where
        'life0: 'async_trait,
        Self: 'async_trait,
    {
        let client = self.client.clone();
        let task = self.runtime.spawn(async move {
            let deadline = Instant::now() + EXPORT_TIMEOUT;
            let res = client.send(request.map(Body::from), deadline).await?;
            let (head, body) = res.into_parts();
            let body = read_body(body, ANSWER_MAX, deadline).await?;
            Ok::<_, crate::outbound::OutboundError>(http::Response::from_parts(head, body))
        });
        Box::pin(async move {
            match task.await {
                Ok(Ok(res)) => Ok(res),
                Ok(Err(err)) => Err(HttpError::from(err)),
                Err(err) => Err(HttpError::from(err)),
            }
        })
    }
}

/// The SDK's providers: flushed and stopped by [`Otel::shutdown`].
#[derive(Debug)]
pub struct Otel {
    tracer: SdkTracerProvider,
    logger: SdkLoggerProvider,
    meter: SdkMeterProvider,
}

impl Otel {
    /// Sends what's still batched and stops the exporters (`shutdown`). Blocks until the last
    /// exports are done: call it off the runtime's workers (`spawn_blocking`), whose requests it
    /// waits for.
    pub fn shutdown(&self) {
        let failed = [
            self.tracer.shutdown().err(),
            self.logger.shutdown().err(),
            self.meter.shutdown().err(),
        ];
        for err in failed.into_iter().flatten() {
            tracing::warn!("otel: shutdown: {err}");
        }
    }
}

/// The tracing layers that feed the providers, before their filters ([`Layers::filtered`]).
pub struct Layers {
    spans: OpenTelemetryLayer<Registry, SdkTracer>,
    logs: OtelLogs,
}

impl std::fmt::Debug for Layers {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Layers").finish_non_exhaustive()
    }
}

/// The spans' layer, with its filter.
pub type SpanLayer = Filtered<
    OpenTelemetryLayer<Registry, SdkTracer>,
    tracing_subscriber::filter::FilterFn<fn(&Metadata<'_>) -> bool>,
    Registry,
>;

impl Layers {
    /// The layers with their filters: this crate's spans, whatever `LOG` says (traces aren't
    /// log lines); the events `log_filter` lets through, but not those of the export's own
    /// crates (an export that logs its own failure would send that again).
    pub fn filtered<S>(self, log_filter: EnvFilter) -> (SpanLayer, impl Layer<S> + Send + Sync)
    where
        S: Subscriber + for<'a> LookupSpan<'a> + Send + Sync,
    {
        let spans: fn(&Metadata<'_>) -> bool = exported_span;
        let spans = self.spans.with_filter(filter_fn(spans));
        let logs = self
            .logs
            .with_filter(log_filter.and(filter_fn(exported_event)));
        (spans, logs)
    }
}

/// Spans that go to the collector: this crate's (requests, wakes).
fn exported_span(meta: &Metadata<'_>) -> bool {
    meta.is_span() && meta.target().starts_with("ensydo_server")
}

/// The crates an export runs through: their events never become log records.
const EXPORT_CRATES: [&str; 6] = ["opentelemetry", "hyper", "h2", "rustls", "tower", "tokio"];

/// Events that become log records.
fn exported_event(meta: &Metadata<'_>) -> bool {
    meta.is_event() && !EXPORT_CRATES.iter().any(|c| meta.target().starts_with(c))
}

/// What the log lines show: everything but the request spans (whose URLs and routes would
/// follow every line logged during a request).
#[must_use]
pub fn in_log_lines(meta: &Metadata<'_>) -> bool {
    !(meta.is_span() && meta.target() == REQUEST_TARGET)
}

/// Starts the SDK for `config`: the providers (with an exporter for each signal that has an
/// endpoint, as `startTelemetry`), the global meter provider, and the layers that feed them.
/// Spans are made even when traces have no endpoint: logs then still carry their request's
/// trace, and opting out still works.
///
/// # Errors
/// The outbound client or an exporter can't be built.
pub fn start(config: &TelemetryConfig, version: &str) -> Result<(Otel, Layers), String> {
    let plan = Plan::of(config, version);
    let http = Exports {
        client: Client::trusted().map_err(|e| e.to_string())?,
        runtime: tokio::runtime::Handle::try_current().map_err(|e| e.to_string())?,
    };
    let resource = plan.resource();

    let mut tracer = SdkTracerProvider::builder().with_resource(resource.clone());
    if let Some(target) = &plan.traces {
        let exporter = SpanExporter::builder()
            .with_http()
            .with_http_client(http.clone())
            .with_protocol(Protocol::HttpBinary)
            .with_endpoint(target.url.clone())
            .with_headers(export_headers(&target.headers))
            .with_timeout(EXPORT_TIMEOUT)
            .build()
            .map_err(|e| format!("traces exporter: {e}"))?;
        tracer = tracer.with_span_processor(Filtering {
            inner: Arc::new(BatchSpanProcessor::builder(exporter).build()),
        });
    }
    let tracer = tracer.build();

    let mut logger = SdkLoggerProvider::builder().with_resource(resource.clone());
    if let Some(target) = &plan.logs {
        let exporter = LogExporter::builder()
            .with_http()
            .with_http_client(http.clone())
            .with_protocol(Protocol::HttpBinary)
            .with_endpoint(target.url.clone())
            .with_headers(export_headers(&target.headers))
            .with_timeout(EXPORT_TIMEOUT)
            .build()
            .map_err(|e| format!("logs exporter: {e}"))?;
        logger = logger.with_log_processor(FilteringLogs {
            inner: Arc::new(BatchLogProcessor::builder(exporter).build()),
        });
    }
    let logger = logger.build();

    let mut meter = SdkMeterProvider::builder().with_resource(resource);
    if let Some(target) = &plan.metrics {
        let exporter = MetricExporter::builder()
            .with_http()
            .with_http_client(http)
            .with_protocol(Protocol::HttpBinary)
            .with_endpoint(target.url.clone())
            .with_headers(export_headers(&target.headers))
            .with_timeout(EXPORT_TIMEOUT)
            .build()
            .map_err(|e| format!("metrics exporter: {e}"))?;
        meter = meter.with_reader(
            PeriodicReader::builder(exporter)
                .with_interval(METRICS_INTERVAL)
                .build(),
        );
    }
    let meter = meter.build();
    global::set_meter_provider(meter.clone());

    let layers = Layers {
        spans: tracing_opentelemetry::layer()
            .with_tracer(tracer.tracer("ensydo"))
            .with_location(false)
            .with_threads(false)
            .with_level(false)
            .with_target(false)
            .with_tracked_inactivity(false),
        logs: OtelLogs {
            logger: logger.logger("console"),
        },
    };
    Ok((
        Otel {
            tracer,
            logger,
            meter,
        },
        layers,
    ))
}

/// Log lines as log records: telemetry.ts' console methods that also `logger.emit`. The body
/// is the line (the message, then the event's fields as `key="…"`), with its level as the
/// severity; the trace is the current span's.
struct OtelLogs {
    logger: SdkLogger,
}

impl<S> Layer<S> for OtelLogs
where
    S: Subscriber + for<'a> LookupSpan<'a>,
{
    fn on_event(&self, event: &tracing::Event<'_>, _ctx: Context<'_, S>) {
        let mut fields = Fields::default();
        event.record(&mut fields);
        let mut body = fields.message.clone().unwrap_or_default();
        for (key, value) in fields.pairs() {
            body.push(' ');
            body.push_str(key);
            body.push('=');
            body.push_str(&quoted(value));
        }
        let (number, text) = match *event.metadata().level() {
            Level::ERROR => (Severity::Error, "ERROR"),
            Level::WARN => (Severity::Warn, "WARN"),
            Level::INFO => (Severity::Info, "INFO"),
            Level::DEBUG | Level::TRACE => (Severity::Debug, "DEBUG"),
        };
        let mut record = self.logger.create_log_record();
        record.set_timestamp(opentelemetry::time::now());
        record.set_severity_number(number);
        record.set_severity_text(text);
        record.set_body(AnyValue::from(body));
        self.logger.emit(record);
    }
}

/// What the processors know of each trace with spans running in this process: its requests
/// still running, whether an opted-out request is in it, and the spans and logs that ended
/// during its requests, held until the last of them ends (a request learns whose it is after it
/// started; several requests can share a client's trace). Forgotten once nothing of it runs here.
#[derive(Default)]
#[expect(
    clippy::disallowed_types,
    reason = "looked up by id, never iterated; opentelemetry's ids aren't Ord"
)]
struct TraceState {
    open: usize,
    requests: HashSet<SpanId>,
    opted_out: bool,
    held: Vec<Box<dyn FnOnce() + Send>>,
}

/// Every trace's state, and the opted-out traces of the last [`OPTED_OUT_KEPT`] (what a request
/// causes later, after its trace was forgotten: telemetry.ts' `optedOutSpans`).
#[derive(Default)]
#[expect(
    clippy::disallowed_types,
    reason = "looked up by id, never iterated; opentelemetry's ids aren't Ord"
)]
struct Traces {
    states: HashMap<TraceId, TraceState>,
    opted_out: HashMap<TraceId, Instant>,
    marked: VecDeque<(TraceId, Instant)>,
}

impl Traces {
    fn opted_out(&self, trace: TraceId) -> bool {
        self.opted_out.contains_key(&trace) || self.states.get(&trace).is_some_and(|s| s.opted_out)
    }

    /// Ends what was held for `trace` once no request of it runs, and forgets it once nothing
    /// of it does.
    fn settle(&mut self, trace: TraceId) -> Vec<Box<dyn FnOnce() + Send>> {
        let Some(state) = self.states.get_mut(&trace) else {
            return Vec::new();
        };
        let release = if state.requests.is_empty() {
            std::mem::take(&mut state.held)
        } else {
            Vec::new()
        };
        if state.open == 0 && state.requests.is_empty() {
            self.states.remove(&trace);
        }
        release
    }
}

static TRACES: LazyLock<Mutex<Traces>> = LazyLock::new(Mutex::default);

fn traces() -> MutexGuard<'static, Traces> {
    TRACES.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The trace of what runs now (the current request's, inside one).
fn current_trace() -> Option<TraceId> {
    trace_of(&OtelContext::current())
}

fn trace_of(cx: &OtelContext) -> Option<TraceId> {
    let span = cx.span();
    let context = span.span_context();
    context.is_valid().then(|| context.trace_id())
}

/// Marks a trace as an opted-out user's: nothing of it reaches the collector (`markOptedOut`).
fn mark_opted_out(trace: TraceId) {
    let now = Instant::now();
    let mut all = traces();
    while let Some(&(old, at)) = all.marked.front() {
        if now.duration_since(at) < OPTED_OUT_KEPT {
            break;
        }
        all.marked.pop_front();
        if all.opted_out.get(&old) == Some(&at) {
            all.opted_out.remove(&old);
        }
    }
    all.opted_out.insert(trace, now);
    all.marked.push_back((trace, now));
    let state = all.states.entry(trace).or_default();
    state.opted_out = true;
    state.held.clear();
}

/// Whether a trace is an opted-out user's.
fn is_opted_out(trace: TraceId) -> bool {
    traces().opted_out(trace)
}

/// The current request is this user's: tagged with their ID (`user.id`), or dropped when they
/// opted out (`identify`). `wants`: their choice, or the instance's default.
pub fn identify(user: Uuid, wants: bool) {
    if wants {
        tracing::Span::current().set_attribute("user.id", user.to_string());
    } else if let Some(trace) = current_trace() {
        mark_opted_out(trace);
    }
}

/// Drops the current request if its user doesn't want telemetry, without tagging it with who
/// they are (`honourOptOut`).
pub fn honour_opt_out(wants: bool) {
    if !wants && let Some(trace) = current_trace() {
        mark_opted_out(trace);
    }
}

/// Holds spans of a trace with requests running, drops an opted-out trace's, takes IDs out of
/// URLs: `FilteringSpanProcessor`.
#[derive(Debug)]
struct Filtering<P> {
    inner: Arc<P>,
}

impl<P: SpanProcessor + 'static> SpanProcessor for Filtering<P> {
    fn on_start(&self, span: &mut SdkSpan, cx: &OtelContext) {
        use opentelemetry::trace::Span as _;
        let trace = span.span_context().trace_id();
        {
            let mut all = traces();
            let opted_out = all.opted_out.contains_key(&trace);
            let state = all.states.entry(trace).or_default();
            state.open += 1;
            state.opted_out |= opted_out;
        }
        self.inner.on_start(span, cx);
    }

    fn on_end(&self, mut span: SpanData) {
        let trace = span.span_context.trace_id();
        let release = {
            let mut all = traces();
            // Not started through this processor.
            let Some(state) = all.states.get_mut(&trace) else {
                return;
            };
            state.open = state.open.saturating_sub(1);
            if !state.opted_out {
                scrub(&mut span);
                let inner = Arc::clone(&self.inner);
                state.held.push(Box::new(move || inner.on_end(span)));
            }
            all.settle(trace)
        };
        for send in release {
            send();
        }
    }

    fn force_flush(&self) -> OTelSdkResult {
        self.inner.force_flush()
    }

    fn shutdown_with_timeout(&self, timeout: Duration) -> OTelSdkResult {
        self.inner.shutdown_with_timeout(timeout)
    }

    fn set_resource(&mut self, resource: &Resource) {
        // Called once, while the provider is built and nothing else holds the processor.
        if let Some(inner) = Arc::get_mut(&mut self.inner) {
            inner.set_resource(resource);
        }
    }
}

/// URLs and paths without their IDs and queries (`scrub`): the request spans' are already, this
/// is for any other span.
fn scrub(span: &mut SpanData) {
    for kv in &mut span.attributes {
        if URL_ATTRIBUTES.contains(&kv.key.as_str())
            && let Value::String(value) = &kv.value
        {
            kv.value = Value::from(telemetry_path(value.as_str()));
        }
    }
}

/// Emails in a log line: the server knows members' emails (mail errors name the recipient).
/// JS's `\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b` without the word boundaries: anything that looks like
/// an address goes.
static EMAIL: LazyLock<Option<fancy_regex::Regex>> = LazyLock::new(|| {
    fancy_regex::Regex::new(r"[A-Za-z0-9_.+-]+@[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+").ok()
});

/// A log line as it goes out: emails and IDs taken out.
#[must_use]
pub fn redact_line(line: &str) -> String {
    let line = match &*EMAIL {
        Some(email) => email.replace_all(line, "<email>").into_owned(),
        // The pattern is fixed; a regex crate that refused it would leave no line out.
        None => return "<redacted>".to_owned(),
    };
    redact_ids(&line)
}

/// Drops logs of opted-out traces, takes emails and IDs out of the others, and holds those
/// written during a request until it ends: `FilteringLogProcessor`.
#[derive(Debug)]
struct FilteringLogs<P> {
    inner: Arc<P>,
}

impl<P: LogProcessor + 'static> LogProcessor for FilteringLogs<P> {
    fn emit(&self, record: &mut SdkLogRecord, scope: &InstrumentationScope) {
        let trace = record.trace_context().map(|t| t.trace_id);
        if trace.is_some_and(is_opted_out) {
            return;
        }
        if let Some(AnyValue::String(body)) = record.body() {
            let redacted = redact_line(body.as_str());
            record.set_body(AnyValue::from(redacted));
        }
        if let Some(trace) = trace {
            let mut all = traces();
            if let Some(state) = all.states.get_mut(&trace)
                && !state.requests.is_empty()
            {
                if !state.opted_out {
                    let inner = Arc::clone(&self.inner);
                    let mut record = record.clone();
                    let scope = scope.clone();
                    state
                        .held
                        .push(Box::new(move || inner.emit(&mut record, &scope)));
                }
                return;
            }
        }
        self.inner.emit(record, scope);
    }

    fn force_flush(&self) -> OTelSdkResult {
        self.inner.force_flush()
    }

    fn shutdown_with_timeout(&self, timeout: Duration) -> OTelSdkResult {
        self.inner.shutdown_with_timeout(timeout)
    }

    fn set_resource(&mut self, resource: &Resource) {
        if let Some(inner) = Arc::get_mut(&mut self.inner) {
            inner.set_resource(resource);
        }
    }
}

/// Paths whose requests are never in telemetry, whoever sends them: feedback (feedback.ts'
/// `untraced`) and usage reports (usage.ts).
fn untraced(path: &str) -> bool {
    path == "/api/usage" || path == "/api/feedback" || path.starts_with("/api/feedback/")
}

/// The request spans' and durations' settings: [`trace_request`]'s state.
#[derive(Clone)]
pub struct Requests {
    inner: Arc<RequestsInner>,
}

struct RequestsInner {
    /// axum's path of each route → its key's (Hono's) pattern, as the span names it.
    routes: BTreeMap<String, String>,
    service: String,
    version: String,
    duration: Histogram<f64>,
}

impl Requests {
    /// For `config`'s service, with `routes` as (axum path, Hono pattern).
    #[must_use]
    pub fn new(
        config: &TelemetryConfig,
        version: &str,
        routes: impl IntoIterator<Item = (String, String)>,
    ) -> Self {
        let meter = global::meter_with_scope(
            InstrumentationScope::builder("@hono/otel")
                .with_version("1.3.0")
                .build(),
        );
        let duration = meter
            .f64_histogram("http.server.request.duration")
            .with_description("Duration of HTTP requests in seconds")
            .with_unit("s")
            .with_boundaries(DURATION_BUCKETS.to_vec())
            .build();
        Self {
            inner: Arc::new(RequestsInner {
                routes: routes.into_iter().collect(),
                service: config.service_name.clone(),
                version: version.to_owned(),
                duration,
            }),
        }
    }
}

/// A `SERVER` span per API request and its duration: `@hono/otel`'s middleware as telemetry.ts
/// sets it up (the client's `traceparent` continued, `user-agent` captured, no count of running
/// requests). The span is named `METHOD /pattern` and holds the URL and route without IDs.
pub async fn trace_request(State(requests): State<Requests>, req: Request, next: Next) -> Response {
    let r = &requests.inner;
    let method = req.method().as_str().to_owned();
    let route = req.extensions().get::<MatchedPath>().map_or_else(
        || "/api/*".to_owned(),
        |p| {
            r.routes
                .get(p.as_str())
                .cloned()
                .unwrap_or_else(|| p.as_str().to_owned())
        },
    );
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("localhost");
    let url = telemetry_path(&format!("http://{host}{}", req.uri().path()));
    let span = tracing::info_span!(
        target: REQUEST_TARGET,
        "request",
        otel.name = format!("{method} {route}"),
        otel.kind = "server",
        otel.status_code = Empty,
        http.request.method = method.as_str(),
        service.name = r.service.as_str(),
        service.version = r.version.as_str(),
        url.full = url.as_str(),
        http.route = route.as_str(),
        http.response.status_code = Empty,
    );
    let parent = TraceContextPropagator::new().extract(&HeaderExtractor(req.headers()));
    let _ = span.set_parent(parent);
    if let Some(ua) = req
        .headers()
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
    {
        span.set_attribute("http.request.header.user-agent", ua.to_owned());
    }
    let id = {
        let cx = span.context();
        let span_ref = cx.span();
        let context = span_ref.span_context();
        context
            .is_valid()
            .then(|| (context.trace_id(), context.span_id()))
    };
    if let Some((trace, span_id)) = id {
        if untraced(req.uri().path()) {
            mark_opted_out(trace);
        }
        traces()
            .states
            .entry(trace)
            .or_default()
            .requests
            .insert(span_id);
    }
    let started = Instant::now();
    let res = next.run(req).instrument(span.clone()).await;
    let status = res.status().as_u16();
    span.record("http.response.status_code", i64::from(status));
    if status >= 500 {
        span.record("otel.status_code", "error");
    }
    if id.is_none_or(|(trace, _)| !is_opted_out(trace)) {
        r.duration.record(
            started.elapsed().as_secs_f64(),
            &[
                KeyValue::new("http.request.method", method),
                KeyValue::new("service.name", r.service.clone()),
                KeyValue::new("service.version", r.version.clone()),
                KeyValue::new("http.route", route),
                KeyValue::new("http.response.status_code", i64::from(status)),
            ],
        );
    }
    if let Some((trace, span_id)) = id {
        let release = {
            let mut all = traces();
            if let Some(state) = all.states.get_mut(&trace) {
                state.requests.remove(&span_id);
            }
            all.settle(trace)
        };
        let opted_out = is_opted_out(trace);
        for send in release {
            if !opted_out {
                send();
            }
        }
    }
    drop(span);
    res
}

/// The context of what runs now, for work it starts that runs on (`tokio::spawn`): spans made
/// there are in its trace, and dropped with it when its user opted out.
#[must_use]
pub fn current_context() -> OtelContext {
    OtelContext::current()
}

/// Open event streams as a gauge, `ensydo.sync.streams`, with `kind=app|view` (apps and read-only
/// list links): `observeSyncStreams`. Counts only. Keep it as long as it should be observed.
#[must_use]
pub fn observe_sync_streams(feed: &Arc<ChangeFeed>) -> ObservableGauge<u64> {
    let feed = Arc::downgrade(feed);
    global::meter("ensydo")
        .u64_observable_gauge("ensydo.sync.streams")
        .with_description("Open sync event streams in this process")
        .with_unit("{stream}")
        .with_callback(move |result| {
            if let Some(feed) = feed.upgrade() {
                let (app, view) = feed.stream_counts();
                let count = |n: usize| u64::try_from(n).unwrap_or(u64::MAX);
                result.observe(count(app), &[KeyValue::new("kind", "app")]);
                result.observe(count(view), &[KeyValue::new("kind", "view")]);
            }
        })
        .build()
}

/// One of the trial funnel's counts, `ensydo.trial.<name>` (Z2BjxUrE: aggregates only, by
/// platform and entry point, never who): trial.ts `count`. Nothing without metrics.
pub fn count_trial(name: &str, attributes: &[KeyValue]) {
    global::meter("ensydo-billing")
        .u64_counter(format!("ensydo.trial.{name}"))
        .build()
        .add(1, attributes);
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::config::OtlpEndpoints;

    fn config(endpoints: OtlpEndpoints) -> TelemetryConfig {
        TelemetryConfig {
            endpoints,
            headers: BTreeMap::from([
                ("Authorization".to_owned(), "Bearer t0ken".to_owned()),
                ("Content-Type".to_owned(), "text/plain".to_owned()),
                ("x-scope".to_owned(), "a b".to_owned()),
            ]),
            service_name: "ensydo-eu".to_owned(),
            default_on: false,
        }
    }

    #[test]
    fn each_signal_goes_to_its_endpoint_with_the_collector_s_headers() {
        let plan = Plan::of(
            &config(OtlpEndpoints {
                traces: Some("https://otlp.example/v1/traces".to_owned()),
                logs: None,
                metrics: Some("https://metrics.example:4318/m".to_owned()),
            }),
            "1.2.3",
        );
        let headers = BTreeMap::from([
            ("Authorization".to_owned(), "Bearer t0ken".to_owned()),
            ("x-scope".to_owned(), "a b".to_owned()),
        ]);
        assert_eq!(
            plan,
            Plan {
                service_name: "ensydo-eu".to_owned(),
                service_version: "1.2.3".to_owned(),
                traces: Some(Target {
                    url: "https://otlp.example/v1/traces".to_owned(),
                    headers: headers.clone(),
                }),
                logs: None,
                metrics: Some(Target {
                    url: "https://metrics.example:4318/m".to_owned(),
                    headers,
                }),
            }
        );
        let resource = plan.resource();
        let attributes: BTreeMap<String, String> = resource
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        assert_eq!(
            attributes,
            BTreeMap::from([
                ("service.name".to_owned(), "ensydo-eu".to_owned()),
                ("service.version".to_owned(), "1.2.3".to_owned()),
            ])
        );
    }

    #[test]
    fn the_startup_line_names_hosts_only() {
        let line = describe(&config(OtlpEndpoints {
            traces: Some("https://otlp.example/otlp/v1/traces?token=x".to_owned()),
            logs: Some("http://[::1]:4318/v1/logs".to_owned()),
            metrics: None,
        }));
        assert_eq!(
            line,
            "telemetry on (ensydo-eu): traces=otlp.example, logs=[::1]:4318, metrics=off"
        );
    }

    #[tokio::test]
    async fn starts_with_any_set_of_signals() {
        for endpoints in [
            OtlpEndpoints {
                traces: Some("http://127.0.0.1:9/v1/traces".to_owned()),
                logs: Some("http://127.0.0.1:9/v1/logs".to_owned()),
                metrics: Some("http://127.0.0.1:9/v1/metrics".to_owned()),
            },
            OtlpEndpoints {
                traces: None,
                logs: Some("http://127.0.0.1:9/v1/logs".to_owned()),
                metrics: None,
            },
        ] {
            let (otel, _layers) = start(&config(endpoints), "dev").unwrap();
            tokio::task::spawn_blocking(move || otel.shutdown())
                .await
                .unwrap();
        }
    }

    #[test]
    fn log_lines_lose_emails_and_ids() {
        assert_eq!(
            redact_line(
                "mail to anna.b+x@mail.example.com failed: Key (space_id)=(6f1c1a52-6a4e-4c8e-9a43-0d9c2b1f7e10)"
            ),
            "mail to <email> failed: Key (space_id)=(<id>)"
        );
    }

    #[test]
    fn feedback_and_usage_are_never_traced() {
        assert!(untraced("/api/usage"));
        assert!(untraced("/api/feedback"));
        assert!(untraced("/api/feedback/admin/x"));
        assert!(!untraced("/api/feedbacks"));
        assert!(!untraced("/api/me"));
    }

    #[test]
    fn an_opted_out_trace_is_remembered_for_what_it_causes_later() {
        let trace = TraceId::from(0x0123_4567_89ab_cdef_u128);
        assert!(!is_opted_out(trace));
        mark_opted_out(trace);
        assert!(is_opted_out(trace));
        // Its state goes once nothing runs; the mark stays.
        let release = traces().settle(trace);
        assert!(release.is_empty());
        assert!(!traces().states.contains_key(&trace));
        assert!(is_opted_out(trace));
    }
}

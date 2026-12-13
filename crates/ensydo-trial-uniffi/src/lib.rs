#![forbid(unsafe_code)]
//! The trial's native binding (crates/docs/adr-001-core-pattern.md): [`OwnCore`] and
//! [`CruxCore`] as UniFFI objects with the JSON face of `ensydo_trial::JsonCore`. Driven by the
//! Kotlin JVM test in `kotlin/`, which answers their storage requests from an in-memory store.

use std::sync::Mutex;

use ensydo_trial::{JsonCore, JsonError, TrialCore};

uniffi::setup_scaffolding!();

/// A failed call, as a Kotlin exception.
#[derive(Debug, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum CoreError {
    /// Bad JSON or a refused answer.
    #[error("{0}")]
    Call(String),
    /// A call panicked earlier and left the core unusable.
    #[error("the core is poisoned")]
    Poisoned,
}

impl From<JsonError> for CoreError {
    fn from(e: JsonError) -> Self {
        Self::Call(e.to_string())
    }
}

/// UniFFI objects are shared (`Arc`), so the core sits behind a lock.
struct Locked<C: TrialCore>(Mutex<JsonCore<C>>);

impl<C: TrialCore> Locked<C> {
    fn with<T>(
        &self,
        f: impl FnOnce(&mut JsonCore<C>) -> Result<T, JsonError>,
    ) -> Result<T, CoreError> {
        let mut core = self.0.lock().map_err(|_| CoreError::Poisoned)?;
        Ok(f(&mut core)?)
    }
}

macro_rules! core_object {
    ($name:ident, $core:ty, $doc:literal) => {
        #[doc = $doc]
        #[derive(uniffi::Object)]
        pub struct $name(Locked<$core>);

        #[uniffi::export]
        impl $name {
            /// A core with nothing open.
            #[uniffi::constructor]
            #[expect(clippy::new_without_default, reason = "a Kotlin class has no Default")]
            pub fn new() -> Self {
                Self(Locked(Mutex::new(JsonCore::new(<$core>::new()))))
            }

            /// An event as JSON in, the requests as JSON out.
            ///
            /// # Errors
            /// When `event` isn't an event.
            pub fn update(&self, event: &str) -> Result<String, CoreError> {
                self.0.with(|c| c.update(event))
            }

            /// Answers request `id` with an output as JSON; the requests that follow as JSON.
            ///
            /// # Errors
            /// When `output` isn't an output, or the request isn't open.
            pub fn resolve(&self, id: u32, output: &str) -> Result<String, CoreError> {
                self.0.with(|c| c.resolve(id, output))
            }

            /// The view model as JSON.
            ///
            /// # Errors
            /// When the core is poisoned.
            pub fn view(&self) -> Result<String, CoreError> {
                self.0.with(|c| c.view())
            }
        }
    };
}

core_object!(
    OwnCore,
    ensydo_trial::own::OwnCore,
    "The slice in our own pattern."
);
core_object!(
    CruxCore,
    ensydo_trial::crux::CruxCore,
    "The slice with crux_core."
);

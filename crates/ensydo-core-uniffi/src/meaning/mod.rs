//! Search by meaning on the device (rOhEQvBu; the web's `apps/web/src/lib/meaning`,
//! docs/crypto-details.md "Search by meaning"): [`Meaning`] keeps the index of the tasks'
//! vectors, embeds what changed in rounds the app runs in the background, and finds the tasks
//! nearest a query. The index is in memory from [`Meaning::open`] on: a search never reads or
//! writes the disk. Its blocks are sealed with the device's storage key
//! (`ensydo_core::meaning::index`) in a file of their own beside the account's
//! (`ensydo_store_sqlite::meaning`), which the app deletes with the account's at logout and
//! Delete everything. The model's files: [`load`], the one place they're read and opened.
//! The app only schedules the rounds and draws (DR-2).

pub mod embed;
pub mod load;
pub mod tokenizer;

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

use ensydo_core::features::sync::random::Stream;
use ensydo_core::meaning::index::{MeaningIndex, MeaningRow, Put};
use ensydo_core::meaning::model::{EmbeddingModel, MODEL, file_url};
use ensydo_core::meaning::page::{Page, PageInput};
use ensydo_core::meaning::rules::MIN_QUERY;
use ensydo_core::screens::search::RelatedHit;
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::random::Random;
use ensydo_store_sqlite::meaning::MeaningFile;
use zeroize::Zeroizing;

use self::embed::Embed;
use crate::Core;

/// Tasks a page of the walk reads.
const PAGE: u32 = 64;
/// Tasks a round embeds at most (the web's `ROUND`): a round is short, so a search or the app
/// closing never waits long for it.
const ROUND: usize = 8;
/// Rounds between writes of the index while a walk goes on; it's written at its end too.
const FLUSH_ROUNDS: u32 = 4;

/// Why search by meaning couldn't do something.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum MeaningError {
    /// The model isn't on this device (not downloaded yet, or removed).
    #[error("the model isn't on this device")]
    Absent,
    /// This build has no runtime for the model.
    #[error("this build can't run the model")]
    Unavailable,
    /// A model file isn't the one built in: a kept one is deleted here (`load::read_kept`), a
    /// download refused (`load::keep_download`), so the next download fetches it again.
    #[error("a model file doesn't match ({reason})")]
    Mismatch {
        /// What differs.
        reason: String,
    },
    /// Anything else (the disk, the runtime, the core).
    #[error("{reason}")]
    Failed {
        /// What happened.
        reason: String,
    },
}

impl MeaningError {
    fn failed(e: &dyn std::fmt::Display) -> Self {
        Self::Failed {
            reason: e.to_string(),
        }
    }
}

/// A model file to download: from `url` (gzipped), at most `download` bytes, to at most `size`
/// bytes unpacked, into a temporary file that [`Meaning::keep_download`] checks and keeps.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ModelDownload {
    /// Where it is.
    pub url: String,
    /// Its SHA-256 (hex), its name on the disk.
    pub sha256: String,
    /// Its size unpacked.
    pub size: u64,
    /// Its size as downloaded (gzipped).
    pub download: u64,
}

/// Where the index is.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MeaningState {
    /// This build can run the model.
    pub available: bool,
    /// The model's files are on the device (their sizes; the hashes are checked at a load).
    pub present: bool,
    /// The model is in memory.
    pub loaded: bool,
    /// Tasks in the index.
    pub indexed: u64,
    /// Tasks there were when the last walk began, with text or not (0 before one): Settings'
    /// "Reading your tasks… {indexed} of {total}".
    pub total: u64,
    /// A walk over every task ended with nothing left to embed: the index is up to date, until
    /// [`Meaning::changed`].
    pub done: bool,
}

/// What a round did.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Round {
    /// Tasks it embedded.
    pub embedded: u32,
    /// Nothing is left to embed: the app stops running rounds until the next change.
    pub done: bool,
}

/// The nonces: the core's random stream from a seed the app hands over at every open.
struct Nonces(Stream);

impl Random for Nonces {
    fn fill(&mut self, dest: &mut [u8]) {
        self.0.fill(dest);
    }
}

/// The index's file, the key and the nonces its blocks are sealed with (`LocalKey` isn't `Sync`:
/// it's held behind the lock).
struct Store {
    file: MeaningFile,
    key: LocalKey,
    nonces: Nonces,
}

/// The index in memory and where the walk over the tasks is.
struct Walk {
    index: MeaningIndex,
    /// The walk goes on after this task id; `None`: it starts at the first.
    after: Option<String>,
    /// The ids the walk saw so far (with text).
    seen: BTreeSet<String>,
    /// Every page so far said all records were read.
    loaded: bool,
    /// The last walk ended and nothing changed since.
    done: bool,
    /// [`Meaning::changed`] calls so far.
    changes: u64,
    /// `changes` when this walk started: a change during the walk means another one.
    started: u64,
    /// Rounds since the index was last written.
    rounds: u32,
    /// The tasks there were when the walk began (Settings' "… of {total}").
    total: u64,
}

/// Opens the model's runtime: [`load::open_runtime`] in a build with the `meaning` feature.
pub type Opener = fn(&Path, &EmbeddingModel) -> Result<Box<dyn Embed>, MeaningError>;

#[cfg(feature = "meaning")]
fn open_runtime(dir: &Path, model: &EmbeddingModel) -> Result<Box<dyn Embed>, MeaningError> {
    Ok(Box::new(load::open_runtime(dir, model)?))
}

#[cfg(not(feature = "meaning"))]
fn open_runtime(_: &Path, _: &EmbeddingModel) -> Result<Box<dyn Embed>, MeaningError> {
    Err(MeaningError::Unavailable)
}

/// Where the tasks come from: the core, a page at a time.
pub trait Pages {
    /// The page after `input.after`.
    ///
    /// # Errors
    /// The core is poisoned.
    fn page(&self, input: PageInput) -> Result<Page, MeaningError>;
}

impl Pages for Core {
    fn page(&self, input: PageInput) -> Result<Page, MeaningError> {
        self.call(move |c| c.meaning_page(&input))
            .map_err(|e| MeaningError::failed(&e))
    }
}

/// Search by meaning on this device: the index of one account (or local profile), and the model.
/// Every method may take long (reading the model, embedding): call them off the main thread.
#[derive(uniffi::Object)]
pub struct Meaning {
    model: &'static EmbeddingModel,
    dir: PathBuf,
    open_runtime: Opener,
    /// This build can run the model.
    available: bool,
    store: Mutex<Store>,
    walk: RwLock<Walk>,
    /// The model in memory, or none. Held only while one text is embedded, so a search waits for
    /// one text of a round at most.
    runtime: Mutex<Option<Box<dyn Embed>>>,
}

#[uniffi::export]
impl Meaning {
    /// Opens the index in the file at `path` (`<the account's database>-meaning`), sealed with
    /// `key` (the storage key as stored, as `SqliteStore.open` takes it), and reads it into
    /// memory; blocks that don't open (another model's, a broken write) are deleted, and so are
    /// the files in `models_dir` that aren't this model's ([`load::sweep`]). `seed`: 32
    /// fresh random bytes, for the nonces. `models_dir`: the directory the model's files are kept
    /// in (theirs alone; public files, kept across accounts).
    ///
    /// # Errors
    /// `key` or `seed` are wrong, or the file can't be opened.
    #[uniffi::constructor]
    pub fn open(
        path: &str,
        key: &str,
        seed: Vec<u8>,
        models_dir: &str,
    ) -> Result<Self, MeaningError> {
        Self::open_with(path, key, seed, models_dir, &MODEL, None)
    }

    /// The state, for Settings and the search's options.
    ///
    /// # Errors
    /// A lock is poisoned.
    pub fn state(&self) -> Result<MeaningState, MeaningError> {
        let walk = self.walk.read().map_err(|_| poisoned())?;
        Ok(MeaningState {
            available: self.available,
            present: load::present(&self.dir, self.model),
            loaded: self.runtime.lock().map_err(|_| poisoned())?.is_some(),
            indexed: u64::try_from(walk.index.count()).unwrap_or(u64::MAX),
            total: walk.total,
            done: walk.done,
        })
    }

    /// The model's files to download from `base` (the instance's model address), those not
    /// on the device yet.
    #[must_use]
    pub fn downloads(&self, base: &str) -> Vec<ModelDownload> {
        downloads_of(&self.dir, self.model, base)
    }

    /// Keeps a downloaded file: `tmp` (unpacked, in the models directory) must be the model's file
    /// `sha256` exactly ([`load::keep_download`]); it is deleted when it isn't.
    ///
    /// # Errors
    /// [`MeaningError::Mismatch`] when it isn't; [`MeaningError::Failed`] when the disk failed.
    pub fn keep_download(&self, tmp: &str, sha256: &str) -> Result<(), MeaningError> {
        let file = load::file_of(self.model, sha256)?;
        load::keep_download(&self.dir, Path::new(tmp), file)
    }

    /// Deletes the model's files (Settings' Remove) and frees the model. The index stays: it is
    /// used again once the model is back.
    ///
    /// # Errors
    /// A file can't be deleted.
    pub fn remove_model(&self) -> Result<(), MeaningError> {
        *self.runtime.lock().map_err(|_| poisoned())? = None;
        load::remove_all(&self.dir)
    }

    /// The tasks changed: the next round starts a new walk.
    ///
    /// # Errors
    /// A lock is poisoned.
    pub fn changed(&self) -> Result<(), MeaningError> {
        let mut walk = self.walk.write().map_err(|_| poisoned())?;
        walk.changes = walk.changes.wrapping_add(1);
        walk.done = false;
        Ok(())
    }

    /// One round of indexing (the web's index rounds): reads the next page of tasks from `core`,
    /// embeds up to 8 that are new or changed, and at the end of a walk over every task drops the
    /// ones gone. Loads the model if it isn't in memory. The app runs rounds in the background
    /// until one is `done`, then again after a change.
    ///
    /// # Errors
    /// The model is absent or doesn't match, or the runtime or the disk failed.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI passes an object as an Arc"
    )]
    pub fn index_round(&self, core: Arc<Core>) -> Result<Round, MeaningError> {
        self.round(&*core)
    }

    /// The tasks nearest `text` in meaning, as the search screen's key takes them (`related`:
    /// `[{id, row, key}]`, JSON), best first; `[]` for a text under three characters, an empty
    /// index or no model. Loads the model if it isn't in memory; touches no file otherwise.
    ///
    /// # Errors
    /// The model doesn't match, or the runtime failed.
    pub fn search(&self, text: &str) -> Result<String, MeaningError> {
        let text = text.trim();
        let empty = || Ok("[]".to_owned());
        if text.chars().count() < MIN_QUERY {
            return empty();
        }
        if !self.available || self.walk.read().map_err(|_| poisoned())?.index.count() == 0 {
            return empty();
        }
        let query = match self.embed(text) {
            Err(MeaningError::Absent | MeaningError::Unavailable) => return empty(),
            other => other?,
        };
        let hits = self
            .walk
            .read()
            .map_err(|_| poisoned())?
            .index
            .search(&query);
        let related: Vec<RelatedHit> = hits
            .into_iter()
            .map(|h| RelatedHit {
                id: h.id,
                row: h.row,
                key: h.key,
            })
            .collect();
        serde_json::to_string(&related).map_err(|e| MeaningError::failed(&e))
    }

    /// Frees the model (after a while unused) and writes what the index holds unwritten.
    ///
    /// # Errors
    /// The disk failed.
    pub fn release(&self) -> Result<(), MeaningError> {
        *self.runtime.lock().map_err(|_| poisoned())? = None;
        let mut walk = self.walk.write().map_err(|_| poisoned())?;
        self.flush(&mut walk)
    }
}

fn poisoned() -> MeaningError {
    MeaningError::Failed {
        reason: "poisoned".to_owned(),
    }
}

impl Meaning {
    /// [`Meaning::open`] with another model and runtime (tests); `None`: this build's runtime.
    ///
    /// # Errors
    /// As [`Meaning::open`].
    #[doc(hidden)]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "as `open`, which UniFFI calls"
    )]
    pub fn open_with(
        path: &str,
        key: &str,
        seed: Vec<u8>,
        models_dir: &str,
        model: &'static EmbeddingModel,
        runtime: Option<Opener>,
    ) -> Result<Self, MeaningError> {
        let key = LocalKey::from_stored(key).map_err(|e| MeaningError::failed(&e))?;
        let seed = Zeroizing::new(
            <[u8; 32]>::try_from(seed.as_slice())
                .map_err(|_| MeaningError::failed(&"the seed isn't 32 bytes"))?,
        );
        let mut file = MeaningFile::open(path).map_err(|e| MeaningError::failed(&e.0))?;
        let rows: Vec<MeaningRow> = file
            .blocks()
            .map_err(|e| MeaningError::failed(&e.0))?
            .into_iter()
            .map(|(id, sealed)| MeaningRow { id, sealed })
            .collect();
        let dir = PathBuf::from(models_dir);
        // An earlier model's files go (not a download being written now: no `.part`).
        let _ = load::sweep(&dir, model, false);
        let mut index = MeaningIndex::new(model.id, model.dims);
        let drop = index.open(&key, &rows);
        if !drop.is_empty() {
            file.write(&[], &drop)
                .map_err(|e| MeaningError::failed(&e.0))?;
        }
        Ok(Self {
            model,
            dir,
            open_runtime: runtime.unwrap_or(open_runtime),
            available: runtime.is_some() || cfg!(feature = "meaning"),
            store: Mutex::new(Store {
                file,
                key,
                nonces: Nonces(Stream::new(&seed)),
            }),
            walk: RwLock::new(Walk {
                index,
                after: None,
                seen: BTreeSet::new(),
                loaded: true,
                done: false,
                changes: 0,
                started: 0,
                rounds: 0,
                total: 0,
            }),
            runtime: Mutex::new(None),
        })
    }

    /// `text`'s vector, the model loaded first if it isn't.
    fn embed(&self, text: &str) -> Result<Vec<f32>, MeaningError> {
        let mut rt = self.runtime.lock().map_err(|_| poisoned())?;
        if rt.is_none() {
            *rt = Some((self.open_runtime)(&self.dir, self.model)?);
        }
        let rt = rt.as_mut().ok_or(MeaningError::Absent)?;
        rt.embed(text)
    }

    /// [`Meaning::index_round`] over any [`Pages`].
    ///
    /// # Errors
    /// As [`Meaning::index_round`].
    #[doc(hidden)]
    pub fn round(&self, pages: &dyn Pages) -> Result<Round, MeaningError> {
        let (after, done) = {
            let walk = self.walk.read().map_err(|_| poisoned())?;
            (walk.after.clone(), walk.done)
        };
        if done {
            return Ok(Round {
                embedded: 0,
                done: true,
            });
        }
        let page = pages.page(PageInput {
            after: after.clone(),
            limit: PAGE,
        })?;
        let need: Vec<usize> = {
            let walk = self.walk.read().map_err(|_| poisoned())?;
            page.items
                .iter()
                .enumerate()
                .filter(|(_, it)| walk.index.key_of(&it.id) != Some(it.key.as_str()))
                .map(|(i, _)| i)
                .take(ROUND.saturating_add(1))
                .collect()
        };
        // The page is taken up to the last task embedded now when more are left to embed in it;
        // whole otherwise.
        let more = need.len() > ROUND;
        let upto = if more {
            need.get(ROUND.saturating_sub(1)).copied()
        } else {
            None
        };
        let mut puts = Vec::new();
        for &i in need.iter().take(ROUND) {
            let Some(it) = page.items.get(i) else {
                continue;
            };
            let mut vecs = Vec::with_capacity(it.texts.len());
            for t in &it.texts {
                vecs.push(self.embed(t)?);
            }
            puts.push(Put {
                id: it.id.clone(),
                key: it.key.clone(),
                vecs,
            });
        }
        let embedded = u32::try_from(puts.len()).unwrap_or(u32::MAX);
        let mut walk = self.walk.write().map_err(|_| poisoned())?;
        walk.index.put(&puts);
        walk.loaded &= page.loaded;
        if after.is_none() {
            walk.total = page.left;
        }
        let taken = upto.map_or(page.items.len(), |u| u.saturating_add(1));
        let seen: Vec<String> = page
            .items
            .iter()
            .take(taken)
            .map(|it| it.id.clone())
            .collect();
        walk.seen.extend(seen);
        let at_end = upto.is_none() && page.next.is_none();
        walk.after = match upto {
            Some(u) => page.items.get(u).map(|it| it.id.clone()),
            None => page.next.clone(),
        };
        walk.rounds = walk.rounds.saturating_add(1);
        if at_end {
            // Only a walk that read every record may drop what it didn't see.
            if walk.loaded {
                let seen = std::mem::take(&mut walk.seen);
                walk.index.keep_only(&seen);
            }
            walk.seen.clear();
            walk.after = None;
            // Up to date when every record was read and nothing changed since the walk began;
            // else another walk follows.
            walk.done = walk.loaded && walk.changes == walk.started;
            walk.loaded = true;
            walk.started = walk.changes;
        }
        if at_end || walk.rounds >= FLUSH_ROUNDS {
            self.flush(&mut walk)?;
        }
        Ok(Round {
            embedded,
            done: walk.done,
        })
    }

    /// Writes the blocks that changed, sealed.
    fn flush(&self, walk: &mut Walk) -> Result<(), MeaningError> {
        walk.rounds = 0;
        if !walk.index.is_dirty() {
            return Ok(());
        }
        let mut store = self.store.lock().map_err(|_| poisoned())?;
        let store = &mut *store;
        let out = walk
            .index
            .flush(&store.key, &mut store.nonces)
            .map_err(|e| MeaningError::failed(&e))?;
        let put: Vec<(String, Vec<u8>)> = out.put.into_iter().map(|r| (r.id, r.sealed)).collect();
        store
            .file
            .write(&put, &out.drop)
            .map_err(|e| MeaningError::failed(&e.0))
    }
}

/// Where the model downloads from: the server's `models` (`InstanceInfo.models`) made whole
/// against its address (`ensydo_core::meaning::model::model_base`, the web's `modelBase`).
#[uniffi::export]
#[must_use]
pub fn meaning_model_base(server: &str, models: &str) -> Option<String> {
    ensydo_core::meaning::model::model_base(server, models)
}

/// Where the model downloads from, read from the server's `/api/instance` answer (`json`) and made
/// whole against `server` (the web's `modelBase`). None: the server offers no model, or its answer
/// isn't JSON.
#[uniffi::export]
#[must_use]
pub fn meaning_base_of_instance(server: &str, json: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(json).ok()?;
    let info = ensydo_core::features::account::instance::instance_info(&value);
    ensydo_core::meaning::model::model_base(server, info.models.as_deref()?)
}

/// The model's files to download from `base` into `models_dir`, those not there yet (the
/// download worker's; [`Meaning::downloads`] without an open index).
#[uniffi::export]
#[must_use]
pub fn meaning_downloads(models_dir: &str, base: &str) -> Vec<ModelDownload> {
    downloads_of(Path::new(models_dir), &MODEL, base)
}

fn downloads_of(dir: &Path, model: &EmbeddingModel, base: &str) -> Vec<ModelDownload> {
    model
        .files
        .iter()
        .filter(|f| !load::present_file(dir, f))
        .map(|f| ModelDownload {
            url: file_url(base, f),
            sha256: f.sha256.to_owned(),
            size: f.size,
            download: f.download,
        })
        .collect()
}

/// Keeps a downloaded file in `models_dir` ([`Meaning::keep_download`] without an open index).
///
/// # Errors
/// [`MeaningError::Mismatch`] when `tmp` isn't the file `sha256` exactly (it's deleted then);
/// [`MeaningError::Failed`] when the disk failed.
#[uniffi::export]
pub fn meaning_keep_download(
    models_dir: &str,
    tmp: &str,
    sha256: &str,
) -> Result<(), MeaningError> {
    let file = load::file_of(&MODEL, sha256)?;
    load::keep_download(Path::new(models_dir), Path::new(tmp), file)
}

/// Deletes every file in `models_dir` that isn't the model's: an earlier model's, a download cut
/// off ([`load::sweep`]). Only while nothing writes the model's files: the download calls it as it
/// starts, holding its writer lock (`ModelFetch.writing`).
///
/// # Errors
/// The directory can't be read, or a file can't be deleted.
#[uniffi::export]
pub fn meaning_sweep(models_dir: &str) -> Result<(), MeaningError> {
    load::sweep(Path::new(models_dir), &MODEL, true)
}

/// The model's whole download, in bytes (Settings' "Not downloaded yet (… MB)", the web's
/// `downloadSize`).
#[uniffi::export]
#[must_use]
pub fn meaning_download_size() -> u64 {
    MODEL.files.iter().map(|f| f.download).sum()
}

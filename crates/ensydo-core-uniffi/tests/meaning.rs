//! Search by meaning through the binding (rOhEQvBu): the index rounds over pages of tasks, the
//! sealed index file, a search, and the model's files checked before they're opened. A stand-in
//! embedder runs everywhere; with the `meaning` feature (ONNX Runtime linked, `ORT_LIB_LOCATION`)
//! the real runtime runs a tiny fake model (`fixtures/meaning`, `make_tiny.py`) in both of its
//! formats. No network.
#![expect(
    clippy::unwrap_used,
    clippy::disallowed_methods,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test reads and writes its files; a panic fails it"
)]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use ensydo_core::meaning::model::{EmbeddingModel, ModelFile, Role};
use ensydo_core::meaning::page::{Page, PageInput, PageItem};
use ensydo_core::meaning::pieces::texts_key;
use ensydo_core_uniffi::meaning::embed::Embed;
use ensydo_core_uniffi::meaning::load::{keep_download, path_of, read_checked};
use ensydo_core_uniffi::meaning::{Meaning, MeaningError, Pages};
use serde_json::Value;

const KEY: &str = "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=";
const OTHER_KEY: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";

const TOKENIZER: ModelFile = ModelFile {
    role: Role::Tokenizer,
    sha256: "54c9cde35e6bf82f52cce98ff6d59e7f31395712e7a0f48d587c968c3334d0eb",
    size: 1475,
    download: 1475,
};

/// The tiny model as ONNX.
const TINY_ONNX: EmbeddingModel = EmbeddingModel {
    id: "tiny",
    name: "Tiny",
    dims: 8,
    max_tokens: 16,
    files: [
        ModelFile {
            role: Role::Model,
            sha256: "10b0bca68c03ab5c4ec80aa160ac916850489d88552eb696a9b45ce02603c6b4",
            size: 1001,
            download: 1001,
        },
        TOKENIZER,
    ],
};

/// The same model converted to ONNX Runtime's format, as the app's will be.
#[cfg(feature = "meaning")]
const TINY_ORT: EmbeddingModel = EmbeddingModel {
    id: "tiny",
    name: "Tiny",
    dims: 8,
    max_tokens: 16,
    files: [
        ModelFile {
            role: Role::Model,
            sha256: "18581d8fd58fe9857d7e747b35a7af5d94c8d76baf00abd67909f27100d475f9",
            size: 4536,
            download: 4536,
        },
        TOKENIZER,
    ],
};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/meaning")
}

/// A fresh directory for one test.
fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ensydo-meaning-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("models")).unwrap();
    d
}

/// Copies the tiny model's files into `models`, named by their hashes.
fn install(models: &Path, model: &EmbeddingModel, source: &str) {
    let tok = model.file(Role::Tokenizer).unwrap();
    std::fs::copy(fixtures().join("tokenizer.json"), path_of(models, tok)).unwrap();
    let m = model.file(Role::Model).unwrap();
    std::fs::copy(fixtures().join(source), path_of(models, m)).unwrap();
}

/// A stand-in embedder: a word's topic is its dimension (as the tiny model's), anything else a
/// little of the last.
struct Words;

impl Embed for Words {
    fn embed(&mut self, text: &str) -> Result<Vec<f32>, MeaningError> {
        let mut v = vec![0.0_f32; 8];
        for w in text.to_lowercase().split_whitespace() {
            let d = match w {
                "milk" | "cheese" | "butter" | "yoghurt" | "käse" => 0,
                "flight" | "hotel" | "passport" | "train" | "reise" => 1,
                "dentist" | "teeth" | "appointment" | "zahnarzt" => 2,
                _ => 7,
            };
            v[d] += if d == 7 { 0.1 } else { 1.0 };
        }
        let n = v.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-9);
        Ok(v.into_iter().map(|x| x / n).collect())
    }
}

fn words(_: &Path, _: &EmbeddingModel) -> Result<Box<dyn Embed>, MeaningError> {
    Ok(Box::new(Words))
}

/// Tasks by id, each its texts, paged as the core's `meaning_page`.
struct Tasks {
    tasks: BTreeMap<String, Vec<String>>,
    loaded: bool,
}

impl Tasks {
    fn new(tasks: &[(&str, &[&str])]) -> Self {
        Self {
            tasks: tasks
                .iter()
                .map(|(id, t)| {
                    (
                        (*id).to_owned(),
                        t.iter().map(|s| (*s).to_owned()).collect(),
                    )
                })
                .collect(),
            loaded: true,
        }
    }
}

impl Pages for Tasks {
    fn page(&self, input: PageInput) -> Result<Page, MeaningError> {
        let after = input.after.unwrap_or_default();
        let ids: Vec<&String> = self.tasks.keys().filter(|id| **id > after).collect();
        let limit = input.limit as usize;
        let more = ids.len() > limit;
        let left = ids.len() as u64;
        let ids = &ids[..ids.len().min(limit)];
        Ok(Page {
            items: ids
                .iter()
                .map(|id| PageItem {
                    id: (*id).clone(),
                    key: texts_key(&self.tasks[*id]),
                    texts: self.tasks[*id].clone(),
                })
                .collect(),
            next: if more {
                ids.last().map(|s| (*s).clone())
            } else {
                None
            },
            loaded: self.loaded,
            left,
        })
    }
}

const SEED: [u8; 32] = [7; 32];

fn open(d: &Path, key: &str, model: &'static EmbeddingModel) -> Meaning {
    Meaning::open_with(
        d.join("db-meaning").to_str().unwrap(),
        key,
        SEED.to_vec(),
        d.join("models").to_str().unwrap(),
        model,
        Some(words),
    )
    .unwrap()
}

fn walk(m: &Meaning, tasks: &Tasks) -> u32 {
    let mut embedded = 0;
    for _ in 0..1000 {
        let r = m.round(tasks).unwrap();
        embedded += r.embedded;
        if r.done {
            return embedded;
        }
    }
    panic!("the walk never ended");
}

fn ids(json: &str) -> Vec<String> {
    let v: Value = serde_json::from_str(json).unwrap();
    v.as_array()
        .unwrap()
        .iter()
        .map(|h| h["id"].as_str().unwrap().to_owned())
        .collect()
}

fn many() -> Tasks {
    let mut t = Tasks::new(&[
        ("a-milk", &["Buy milk and cheese"]),
        ("b-flight", &["Book the flight", "dentist passport"]),
        ("c-dentist", &["Call the dentist"]),
    ]);
    // Enough to fill more than one page and round.
    for i in 0..150 {
        t.tasks
            .insert(format!("z{i:03}"), vec![format!("note number {i}")]);
    }
    t
}

#[test]
fn rounds_index_every_task_and_a_search_finds_them_by_meaning() {
    let d = dir("rounds");
    let m = open(&d, KEY, &TINY_ONNX);
    let tasks = many();
    assert_eq!(
        m.search("cheese").unwrap(),
        "[]",
        "an empty index finds nothing"
    );
    assert_eq!(walk(&m, &tasks), 153);
    assert_eq!(m.state().unwrap().indexed, 153);
    assert_eq!(
        m.state().unwrap().total,
        153,
        "Settings' \"… of {{total}}\""
    );
    assert!(m.state().unwrap().done);

    let hits: Value = serde_json::from_str(&m.search("yoghurt and butter").unwrap()).unwrap();
    assert_eq!(hits[0]["id"], "a-milk");
    assert_eq!(hits[0]["row"], 0);
    assert_eq!(hits[0]["key"], texts_key(&tasks.tasks["a-milk"]).as_str());
    let hits: Value = serde_json::from_str(&m.search("passport dentist").unwrap()).unwrap();
    assert_eq!(
        (hits[0]["id"].as_str(), hits[0]["row"].as_u64()),
        (Some("b-flight"), Some(1))
    );
    assert_eq!(m.search("te").unwrap(), "[]", "under three characters");

    // Nothing changed: no work.
    assert_eq!(m.round(&tasks).unwrap().embedded, 0);
}

#[test]
fn the_download_base_comes_from_the_servers_instance_answer() {
    use ensydo_core_uniffi::meaning::{meaning_base_of_instance, meaning_download_size};
    let server = "https://tasks.example";
    assert_eq!(
        meaning_base_of_instance(server, r#"{"models":"/api/models"}"#).as_deref(),
        Some("https://tasks.example/api/models")
    );
    assert_eq!(
        meaning_base_of_instance(server, r#"{"telemetry":"off"}"#),
        None
    );
    assert_eq!(meaning_base_of_instance(server, "not json"), None);
    assert!(meaning_download_size() > 0);
}

#[test]
fn a_change_embeds_only_what_changed_and_a_whole_walk_drops_what_is_gone() {
    let d = dir("changes");
    let m = open(&d, KEY, &TINY_ONNX);
    let mut tasks = many();
    walk(&m, &tasks);
    tasks
        .tasks
        .insert("c-dentist".into(), vec!["Zahnarzt appointment".into()]);
    tasks.tasks.remove("a-milk");
    // Until the app says so, the index stays as it is.
    assert!(m.round(&tasks).unwrap().done);
    m.changed().unwrap();
    assert_eq!(walk(&m, &tasks), 1);
    assert_eq!(m.state().unwrap().indexed, 152);
    assert!(!ids(&m.search("milk cheese").unwrap()).contains(&"a-milk".to_owned()));

    // A walk that didn't read every record (the start isn't done) drops nothing.
    tasks.tasks.remove("b-flight");
    tasks.loaded = false;
    m.changed().unwrap();
    for _ in 0..5 {
        m.round(&tasks).unwrap();
    }
    assert_eq!(m.state().unwrap().indexed, 152);
    tasks.loaded = true;
    walk(&m, &tasks);
    assert_eq!(m.state().unwrap().indexed, 151);
}

#[test]
fn the_index_is_kept_sealed_and_another_key_opens_none_of_it() {
    let d = dir("sealed");
    let tasks = many();
    {
        let m = open(&d, KEY, &TINY_ONNX);
        walk(&m, &tasks);
        m.release().unwrap();
    }
    let raw = std::fs::read(d.join("db-meaning")).unwrap();
    let wal = std::fs::read(d.join("db-meaning-wal")).unwrap_or_default();
    for bytes in [&raw, &wal] {
        let found = bytes.windows(6).any(|w| w == b"a-milk");
        assert!(!found, "a task's id is only inside the sealed blocks");
    }
    let m = open(&d, KEY, &TINY_ONNX);
    assert_eq!(m.state().unwrap().indexed, 153, "opened again, in memory");
    assert_eq!(ids(&m.search("cheese").unwrap())[0], "a-milk");
    drop(m);

    let m = open(&d, OTHER_KEY, &TINY_ONNX);
    assert_eq!(
        m.state().unwrap().indexed,
        0,
        "another key's blocks are dropped"
    );
}

#[test]
fn a_model_file_is_read_only_when_its_size_and_hash_match() {
    let d = dir("checked");
    let models = d.join("models");
    let file = &TINY_ONNX.files[0];
    let source = fixtures().join("tiny.onnx");
    assert!(matches!(
        read_checked(&models.join("none"), file),
        Err(MeaningError::Absent)
    ));
    assert_eq!(read_checked(&source, file).unwrap().len(), 1001);

    // One byte changed, same size: refused for its hash.
    let mut bytes = std::fs::read(&source).unwrap();
    bytes[500] ^= 1;
    let tampered = models.join("tampered");
    std::fs::write(&tampered, &bytes).unwrap();
    assert!(matches!(
        read_checked(&tampered, file),
        Err(MeaningError::Mismatch { .. })
    ));
    // Longer: refused for its size.
    bytes.push(0);
    std::fs::write(&tampered, &bytes).unwrap();
    assert!(matches!(
        read_checked(&tampered, file),
        Err(MeaningError::Mismatch { .. })
    ));

    // A download is kept only when it matches, and deleted when it doesn't.
    assert!(keep_download(&models, &tampered, file).is_err());
    assert!(!tampered.exists());
    let tmp = models.join("download.part");
    std::fs::copy(&source, &tmp).unwrap();
    keep_download(&models, &tmp, file).unwrap();
    assert!(path_of(&models, file).exists() && !tmp.exists());
}

#[test]
fn downloads_list_what_is_missing_and_remove_deletes_the_model() {
    let d = dir("downloads");
    let m = open(&d, KEY, &TINY_ONNX);
    let all = m.downloads("https://models.example/m");
    assert_eq!(all.len(), 2);
    assert_eq!(
        all[0].url,
        format!("https://models.example/m/{}.gz", TINY_ONNX.files[0].sha256)
    );
    assert_eq!((all[0].size, all[0].download), (1001, 1001));
    install(&d.join("models"), &TINY_ONNX, "tiny.onnx");
    assert!(m.downloads("https://models.example/m").is_empty());
    assert!(m.state().unwrap().present);
    let tmp = d.join("models").join(format!("{}.part", TOKENIZER.sha256));
    std::fs::write(&tmp, b"cut off").unwrap();
    m.remove_model().unwrap();
    assert!(!m.state().unwrap().present);
    assert!(!tmp.exists());
    assert!(matches!(
        m.keep_download("x", "not a hash of the model"),
        Err(MeaningError::Mismatch { .. })
    ));
}

#[cfg(not(feature = "meaning"))]
#[test]
fn without_the_runtime_search_by_meaning_is_unavailable_and_finds_nothing() {
    let d = dir("unavailable");
    let m = Meaning::open_with(
        d.join("db-meaning").to_str().unwrap(),
        KEY,
        SEED.to_vec(),
        d.join("models").to_str().unwrap(),
        &TINY_ONNX,
        None,
    )
    .unwrap();
    install(&d.join("models"), &TINY_ONNX, "tiny.onnx");
    assert!(!m.state().unwrap().available);
    assert!(matches!(m.round(&many()), Err(MeaningError::Unavailable)));
    assert_eq!(m.search("cheese").unwrap(), "[]");
}

#[cfg(feature = "meaning")]
mod runtime {
    use super::*;

    fn real(d: &Path, model: &'static EmbeddingModel) -> Meaning {
        Meaning::open_with(
            d.join("db-meaning").to_str().unwrap(),
            KEY,
            SEED.to_vec(),
            d.join("models").to_str().unwrap(),
            model,
            None,
        )
        .unwrap()
    }

    fn finds_by_meaning(name: &str, model: &'static EmbeddingModel, source: &str) {
        let d = dir(name);
        let m = real(&d, model);
        assert!(m.state().unwrap().available);
        assert!(matches!(m.round(&many()), Err(MeaningError::Absent)));
        install(&d.join("models"), model, source);
        let tasks = Tasks::new(&[
            ("a", &["Buy milk and cheese"]),
            ("b", &["Book the train and hotel"]),
            ("c", &["Call the dentist"]),
        ]);
        walk(&m, &tasks);
        assert!(m.state().unwrap().loaded);
        assert_eq!(ids(&m.search("Käse und Butter").unwrap())[0], "a");
        assert_eq!(ids(&m.search("Reise mit dem Zug").unwrap())[0], "b");
        assert_eq!(ids(&m.search("teeth hurt").unwrap())[0], "c");
        m.release().unwrap();
        assert!(!m.state().unwrap().loaded);
        // Loaded again for a search, checked again.
        assert_eq!(ids(&m.search("yogurt").unwrap())[0], "a");
    }

    #[test]
    fn the_runtime_runs_the_onnx_model() {
        finds_by_meaning("onnx", &TINY_ONNX, "tiny.onnx");
    }

    #[test]
    fn the_runtime_runs_the_ort_model() {
        finds_by_meaning("ort", &TINY_ORT, "tiny.ort");
    }

    #[test]
    fn a_changed_model_file_is_refused_before_the_runtime_sees_it() {
        let d = dir("refused");
        install(&d.join("models"), &TINY_ONNX, "tiny.onnx");
        let path = path_of(&d.join("models"), &TINY_ONNX.files[0]);
        let mut bytes = std::fs::read(&path).unwrap();
        bytes[600] ^= 1;
        std::fs::write(&path, &bytes).unwrap();
        let m = real(&d, &TINY_ONNX);
        assert!(matches!(
            m.round(&many()),
            Err(MeaningError::Mismatch { .. })
        ));
        assert!(!m.state().unwrap().loaded);
    }
}

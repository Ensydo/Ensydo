//! Titles and descriptions typed in the old Android app that it hadn't stored when it was
//! replaced (`kept-edits.ts` in the web app: `ensydo:typed:` in its `localStorage`). The move
//! brings them as [`TYPED_EDITS`], and the first start of the engine writes them, as the old app's
//! next start would have.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::items::update_item;
use super::{Result, fail, fields_of, type_of};
use crate::merge::{Obj, merge_text};
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// The meta value they wait in: a list of [`Edit`] lists, one per page of the old app. Empty
/// once all are written.
pub const TYPED_EDITS: &str = "typedEdits";

/// `TextField`
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Field {
    Title,
    Body,
}

impl Field {
    const fn name(self) -> &'static str {
        match self {
            Self::Title => "title",
            Self::Body => "body",
        }
    }
}

/// `TextEdit`: the whole text before and after. (No `Debug`: it's what someone wrote.)
#[derive(Clone, Serialize, Deserialize)]
struct Edit {
    id: String,
    field: Field,
    /// What the task had when this was typed.
    from: String,
    to: String,
}

/// Writes what [`TYPED_EDITS`] holds (`KeptEdits.restore`), before anything shows. A title changed
/// since stays as it is; a description is merged with what it is now. Edits that were stored after
/// all are left out: merged again, their text would be there twice. One that can't be written
/// stays for the next start, and the others are written all the same.
///
/// # Errors
/// The value can't be read (it stays as it is), or the engine's.
pub async fn restore<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<()> {
    let kept = engine.storage.get_meta(TYPED_EDITS).await?;
    let Some(kept) = kept.filter(|v| !v.is_empty()) else {
        return Ok(());
    };
    let pages: Vec<Vec<Edit>> =
        serde_json::from_str(&kept).map_err(|_| fail("the typed edits can't be read"))?;
    let mut waiting = by_field(pages);
    let mut failed = None;
    let mut at = 0;
    while let Some(edits) = waiting.get(at).cloned() {
        match write(engine, edits, &mut waiting, at).await {
            Ok(()) => {
                waiting.remove(at);
            }
            Err(e) => {
                failed.get_or_insert(e);
                at += 1;
            }
        }
    }
    keep(engine, &waiting).await?;
    failed.map_or(Ok(()), Err)
}

/// Each page's edits of one task's title or description, in the order they were made.
fn by_field(pages: Vec<Vec<Edit>>) -> Vec<Vec<Edit>> {
    let mut all: Vec<Vec<Edit>> = Vec::new();
    for page in pages {
        let mut of_page: Vec<Vec<Edit>> = Vec::new();
        for e in page {
            let same = of_page.iter_mut().find(|g| {
                g.first()
                    .is_some_and(|f| f.id == e.id && f.field == e.field)
            });
            match same {
                Some(group) => group.push(e),
                None => of_page.push(vec![e]),
            }
        }
        all.append(&mut of_page);
    }
    all
}

/// Notes `waiting`, or that nothing is.
async fn keep<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    waiting: &[Vec<Edit>],
) -> Result<()> {
    let value = if waiting.is_empty() {
        String::new()
    } else {
        serde_json::to_string(waiting).map_err(|_| fail("the typed edits can't be kept"))?
    };
    Ok(engine.storage.set_meta(TYPED_EDITS, &value).await?)
}

/// One field's `edits` (those at `at` of `waiting`), `#restoreKey`'s loop.
async fn write<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    edits: Vec<Edit>,
    waiting: &mut [Vec<Edit>],
    at: usize,
) -> Result<()> {
    let Some((id, field)) = edits.first().map(|e| (e.id.clone(), e.field)) else {
        return Ok(());
    };
    let record = engine.storage.get(&id).await?;
    let Some(payload) = record
        .and_then(|r| r.payload)
        .filter(|p| type_of(p) == "item")
    else {
        return Ok(());
    };
    let now = fields_of(&payload)
        .get(field.name())
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let Some(text) = text_of(&edits, field, &now) else {
        return Ok(());
    };
    // Noted as what it's about to become: a start cut off here doesn't merge it in again.
    if let Some(group) = waiting.get_mut(at) {
        *group = vec![Edit {
            id: id.clone(),
            field,
            from: now,
            to: text.clone(),
        }];
    }
    keep(engine, waiting).await?;
    let mut changes = Obj::new();
    changes.insert(field.name().into(), Value::String(text));
    update_item(engine, &id, changes).await
}

/// What a field that is `now` becomes with `edits`; `None` when it stays.
fn text_of(edits: &[Edit], field: Field, now: &str) -> Option<String> {
    let start = if let Some(at) = edits.iter().rposition(|e| e.to == now || e.from == now) {
        // Stored up to here: only what came after it is left.
        at + usize::from(edits.get(at).is_some_and(|e| e.to == now))
    } else {
        // None matches: from the last text they were typed over on, not from a failed edit before it.
        let run = edits
            .iter()
            .zip(edits.iter().skip(1))
            .rposition(|(before, e)| e.from != before.to);
        run.map_or(0, |i| i + 1)
    };
    let from = &edits.get(start)?.from;
    let to = &edits.last()?.to;
    let text = if now == from {
        to.clone()
    } else if field == Field::Body {
        merge_text(now, from, to)
    } else {
        return None;
    };
    (text != now).then_some(text)
}

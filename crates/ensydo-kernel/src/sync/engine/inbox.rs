//! Which list is the user's Inbox, kept in their settings (`inbox`), which only they write, and
//! noted on this device in the personal space's stored entry ([`SpaceInfo::inbox`]). The mark in
//! a list's own record is every member's to write, so it only finds the Inbox while the settings
//! name none.

use ensydo_types::protocol::{SpaceInfo, SpaceKind, SpaceRole};
use serde_json::Value;

use super::{Result, SyncEngine, meta};
use crate::members::list_owner;
use crate::nesting::has_member_records;
use crate::repo::settings::{settings_record_id, update_settings, update_settings_at};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use crate::view::{ListOwners, inbox};

/// The wall time and counter before every other: any device's own choice wins over a value
/// stamped with it.
const FIRST: &str = "000000000000";

/// The spaces a device stores, their entries as the server lists them but for the Inbox noted.
fn noting(spaces: &mut [SpaceInfo], is: Option<&str>) {
    for s in spaces {
        s.inbox = is
            .filter(|_| s.kind == SpaceKind::Personal)
            .map(str::to_owned);
    }
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// Stores the spaces a pull listed, with the Inbox noted as it is then (`first`: what a
    /// personal space not stored before gets).
    pub(super) async fn store_spaces(&self, spaces: &[SpaceInfo], first: &str) -> Result<()> {
        self.update_spaces(|was| {
            let had = was.iter().find(|s| s.kind == SpaceKind::Personal);
            let is = had.map_or(Some(first), |s| s.inbox.as_deref());
            let mut next = spaces.to_vec();
            noting(&mut next, is);
            next
        })
        .await
    }

    /// Notes `is` as the Inbox, unless another was noted than `was` since. (Nothing where no
    /// spaces are stored: no sync yet, the marks say it.)
    async fn note_inbox(&self, was: Option<&str>, is: &str) -> Result<()> {
        self.update_spaces(|mut spaces| {
            if inbox::noted(&spaces) == was {
                noting(&mut spaces, Some(is));
            }
            spaces
        })
        .await
    }

    async fn update_spaces(&self, f: impl Fn(Vec<SpaceInfo>) -> Vec<SpaceInfo>) -> Result<()> {
        let mut failed = None;
        self.storage
            .update_meta(meta::SPACES, &mut |saved| {
                failed = None;
                let next = || {
                    let was: Vec<SpaceInfo> = match saved.as_deref() {
                        Some(s) if !s.is_empty() => serde_json::from_str(s)?,
                        _ => Vec::new(),
                    };
                    serde_json::to_string(&f(was))
                };
                match next() {
                    Ok(next) if saved.as_deref() == Some(next.as_str()) => None,
                    Ok(next) => Some(next),
                    Err(e) => {
                        failed = Some(e.into());
                        None
                    }
                }
            })
            .await?;
        failed.map_or(Ok(()), Err)
    }

    /// The Inbox about to be made here ([`crate::repo::lists::create_list`]): noted before its
    /// record is stored, named in the settings once the server has it ([`Self::settle_inbox`]).
    pub(crate) async fn inbox_made(&self, id: &str) -> Result<()> {
        let spaces = self.spaces().await?;
        if spaces.iter().any(|s| s.kind == SpaceKind::Personal) {
            self.note_inbox(inbox::noted(&spaces), id).await?;
        }
        Ok(())
    }

    /// The list the settings name as the Inbox; `None` when they can't be read yet, else with
    /// whether there are settings at all.
    async fn chosen_inbox(&self) -> Result<Option<(Option<String>, bool)>> {
        let settings = self
            .personal_record(&settings_record_id(self).await?)
            .await?;
        let Some(settings) = settings else {
            return Ok(Some((None, false)));
        };
        let Some(p) = settings.payload else {
            return Ok(None);
        };
        let named = (p.get("fields"))
            .and_then(|f| f.get("inbox"))
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty());
        Ok(Some((named.map(str::to_owned), true)))
    }

    /// Whether this list is the user's: what their own devices noted goes before the server's
    /// word, but for a handover under way. `None`: neither says anything of it.
    async fn is_mine(&self, spaces: &[SpaceInfo], id: &str) -> Result<Option<bool>> {
        let listed = spaces.iter().find(|s| s.id == id);
        let owner = listed.map(|s| s.kind == SpaceKind::List && s.role == SpaceRole::Owner);
        Ok(match list_owner(self, id).await? {
            Some(o) if o.user != self.personal_space() => Some(false),
            Some(o) if o.next.is_none() => Some(true),
            _ => owner,
        })
    }

    /// Whether the list is here and no list in the trash (`None`: not here or not to be read).
    async fn list_here(&self, id: &str) -> Result<Option<bool>> {
        let record = self.storage.get(id).await?;
        let payload = record.as_ref().and_then(|r| r.payload.as_ref());
        Ok(inbox::trashed(payload).map(|trashed| !trashed))
    }

    /// A new device's first sync: the list the settings name is the Inbox as soon as it's here;
    /// which it is without one named, the whole pull says ([`Self::settle_inbox`]).
    pub(super) async fn note_named_inbox(&self) -> Result<()> {
        let spaces = self.spaces().await?;
        if inbox::noted(&spaces) != Some(inbox::UNSURE) {
            return Ok(());
        }
        if let Some((Some(id), _)) = self.chosen_inbox().await?
            && self.is_mine(&spaces, &id).await? == Some(true)
            && self.list_here(&id).await? == Some(true)
        {
            self.note_inbox(Some(inbox::UNSURE), &id).await?;
        }
        Ok(())
    }

    /// After a pull: notes which list is the Inbox where [`ListOwners`] finds it, and names it in
    /// the settings when they name none (or one that is gone, in the trash, unreadable or someone
    /// else's now). Whether it waits for the server to have the one found: it can be named after
    /// the next pull.
    ///
    /// A pull may have left something out, so what a new device finds on its own in its first one
    /// gives way to every other device's choice.
    pub(super) async fn settle_inbox(&self) -> Result<bool> {
        let spaces = self.spaces().await?;
        // (Settings that can't be read yet name it still.)
        let Some((chosen, settings)) = self.chosen_inbox().await? else {
            return Ok(false);
        };
        let noted = inbox::noted(&spaces);
        let listed = |id: &str| {
            (spaces.iter())
                .any(|s| s.id == id && s.kind == SpaceKind::List && s.role == SpaceRole::Owner)
        };

        let mut mine = false;
        if let Some(id) = &chosen {
            mine = self.is_mine(&spaces, id).await? == Some(true);
            let usable = mine
                && match self.list_here(id).await? {
                    Some(here) => here,
                    // No app can show it, unless this sync isn't through yet (its key may still
                    // come).
                    None => {
                        let st = self.st();
                        st.again || st.paused_spaces.contains(id)
                    }
                };
            if usable {
                self.note_inbox(noted, id).await?;
                return Ok(false);
            }
        }

        let first = noted == Some(inbox::UNSURE);
        // Noted before: made here, or found by the sync before this one.
        let before = noted.filter(|id| {
            !matches!(*id, inbox::NONE | inbox::UNSURE) && chosen.as_deref() != Some(id)
        });
        let mut is = None;
        if let Some(id) = before
            && self.list_here(id).await? == Some(true)
            && self.is_mine(&spaces, id).await? != Some(false)
        {
            is = Some(id.to_owned());
        }
        if is.is_none() {
            is = (self.marked_inbox(&spaces, chosen.is_some() || (!settings && noted.is_some())))
                .await?;
        }
        let Some(is) = is else {
            // (The one named stays noted in the trash: it may come back.)
            let is = chosen.filter(|_| mine).unwrap_or_default();
            self.note_inbox(noted, &is).await?;
            return Ok(false);
        };
        self.note_inbox(noted, &is).await?;
        if !listed(&is) {
            return Ok(true);
        }
        if first && chosen.is_some() {
            // The next sync names it, should the one named be gone still.
            return Ok(false);
        }
        let changes = [("inbox".to_owned(), Value::String(is))]
            .into_iter()
            .collect();
        if first || (!settings && noted == Some(inbox::NONE)) {
            let t = format!("{FIRST}{}", self.device());
            update_settings_at(self, &changes, |_| t.clone()).await?;
        } else {
            update_settings(self, &changes).await?;
        }
        Ok(false)
    }

    /// The Inbox by the lists' marks (`strict`: only one this account's own records say is
    /// theirs alone).
    async fn marked_inbox(&self, spaces: &[SpaceInfo], strict: bool) -> Result<Option<String>> {
        let lists = self.storage.list_records().await?;
        let marked: Vec<_> = (lists.iter())
            .filter_map(|r| inbox::marked(&r.id, r.payload.as_ref()))
            .collect();
        if marked.is_empty() {
            return Ok(None);
        }
        // Whose a list is, who was in it and since when it's here, by what only the user
        // writes; and by whom the list itself names.
        let own_records = self.storage.by_space(self.personal_space()).await?;
        let mut owners = ListOwners::of(spaces).unnamed(strict).with_personal(
            self.personal_space(),
            own_records.iter().filter_map(|r| r.payload.as_ref()),
        );
        for m in &marked {
            if owners.is_own(&m.id) && has_member_records(self, &m.id).await? {
                owners.shared(&m.id);
            }
        }
        Ok(inbox::inbox_of(&lists, &owners))
    }
}

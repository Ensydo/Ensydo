//! `groups.ts` on `ensydo-kernel`'s `groups`. The `GroupsApi` is the account binding's
//! [`JsApi`](super::account), keeping what it throws where the engine does, so it reaches the
//! caller as it is; the flows on a `Sharer` take nesting's [`JsSharer`].

use std::rc::Rc;

use ensydo_kernel::account::AccountError;
use ensydo_kernel::groups;
use ensydo_kernel::nesting::Sharer;
use ensydo_kernel::protocol_groups::{
    GroupInfo, GroupInvite, GroupInvited, GroupPerson, GroupRequest, GroupSpace, GroupsResponse,
    PendingInvite,
};
use ensydo_kernel::sharing::SharingError;
use ensydo_types::protocol::SpaceRole;
use wasm_bindgen::prelude::*;

use super::account::{JsApi, now_in, on_engine, share_in};
use super::nesting::{JsSharer, list_in, lists_in, role_in};
use super::sharing::user_in;
use super::sync::{carry, thrown_of};
use super::view_links::engine_in;
use crate::convert::{get, items, object, promise};
use crate::host;

/// `null` or `undefined`.
fn nullish(v: &JsValue) -> bool {
    v.is_null() || v.is_undefined()
}

/// A string property, `""` for anything else.
fn text(v: &JsValue, name: &str) -> Result<String, JsValue> {
    Ok(get(v, name)?.as_string().unwrap_or_default())
}

/// A list of strings.
fn strings(v: &JsValue) -> Result<Vec<String>, JsValue> {
    Ok(items(v)?
        .iter()
        .map(|s| s.as_string().unwrap_or_default())
        .collect())
}

/// A `UserInfo` with `agentOf`.
fn person_in(v: &JsValue) -> Result<GroupPerson, JsValue> {
    Ok(GroupPerson {
        user: user_in(v)?,
        agent_of: get(v, "agentOf")?.as_string(),
    })
}

/// A `PendingInvite`.
fn pending_in(v: &JsValue) -> Result<PendingInvite, JsValue> {
    let user = get(v, "user")?;
    Ok(PendingInvite {
        id: text(v, "id")?,
        email: text(v, "email")?,
        invited_by: text(v, "invitedBy")?,
        user: if nullish(&user) {
            None
        } else {
            Some(user_in(&user)?)
        },
    })
}

/// A `GroupInfo` (or a `Group`: its `name` is [`name_of`]'s).
fn group_in(v: &JsValue) -> Result<GroupInfo, JsValue> {
    let sealed_by = get(v, "sealedBy")?;
    Ok(GroupInfo {
        id: text(v, "id")?,
        owner: text(v, "owner")?,
        sealed: text(v, "sealed")?,
        sealed_by: if nullish(&sealed_by) {
            None
        } else {
            Some(user_in(&sealed_by)?)
        },
        members: items(&get(v, "members")?)?
            .iter()
            .map(person_in)
            .collect::<Result<_, _>>()?,
        invited: items(&get(v, "invited")?)?
            .iter()
            .map(|i| {
                Ok::<_, JsValue>(GroupInvited {
                    person: person_in(i)?,
                    invite_id: text(i, "inviteId")?,
                })
            })
            .collect::<Result<_, _>>()?,
        spaces: items(&get(v, "spaces")?)?
            .iter()
            .map(|sp| {
                Ok::<_, JsValue>(GroupSpace {
                    id: text(sp, "id")?,
                    added_by: get(sp, "addedBy")?.as_string(),
                    role: role_in(&get(sp, "role")?),
                    missing: strings(&get(sp, "missing")?)?,
                })
            })
            .collect::<Result<_, _>>()?,
        pending: items(&get(v, "pending")?)?
            .iter()
            .map(pending_in)
            .collect::<Result<_, _>>()?,
    })
}

/// A `Group`'s `name` (`null`: it can't be read).
fn name_of(v: &JsValue) -> Result<Option<String>, JsValue> {
    Ok(get(v, "name")?.as_string())
}

/// Groups with their names.
fn groups_in(v: &JsValue) -> Result<Vec<(GroupInfo, Option<String>)>, JsValue> {
    items(v)?
        .iter()
        .map(|g| Ok((group_in(g)?, name_of(g)?)))
        .collect()
}

/// A `GroupInvite`.
fn invite_in(v: &JsValue) -> Result<GroupInvite, JsValue> {
    Ok(GroupInvite {
        id: text(v, "id")?,
        group_id: text(v, "groupId")?,
        from: user_in(&get(v, "from")?)?,
        sealed: text(v, "sealed")?,
        shares: items(&get(v, "shares")?)?
            .iter()
            .map(share_in)
            .collect::<Result<_, _>>()?,
    })
}

/// A `GroupRequest` (its `groupId` as the share request's `spaceId`).
fn request_in(v: &JsValue) -> Result<GroupRequest, JsValue> {
    Ok(GroupRequest {
        id: text(v, "id")?,
        space_id: text(v, "groupId")?,
        from: user_in(&get(v, "from")?)?,
        expires_at: text(v, "expiresAt")?,
        accepted: get(v, "accepted")?.is_truthy(),
    })
}

/// A Promise of a flow on `s.engine` alone (`Pick<Sharer, 'engine'>`) and `api`.
fn on_s<F, Fut>(s: &JsValue, api: JsValue, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<super::sync::Engine>, Rc<JsApi>) -> Fut,
    Fut: Future<Output = Result<JsValue, AccountError>> + 'static,
{
    match get(s, "engine").and_then(|e| engine_in(&e)) {
        Ok(e) => on_engine(e, api, f),
        Err(err) => js_sys::Promise::reject(&err),
    }
}

/// A Promise of a flow on the `Sharer` `s` and `api`.
pub(super) fn on_sharer<F, Fut>(s: &JsValue, api: JsValue, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<JsSharer>, Rc<JsApi>) -> Fut + 'static,
    Fut: Future<Output = Result<JsValue, SharingError>> + 'static,
{
    let s = JsSharer::new(s).map(Rc::new);
    promise(async move {
        let s = s?;
        let api = Rc::new(JsApi::new(api, thrown_of(s.engine())));
        let out = f(s.clone(), api).await;
        super::sync::store_history(s.engine_rc());
        out.map_err(|e| s.fail(e))
    })
}

/// A JS argument that isn't what TS takes, as the error TS would meet there.
fn bad(s: &JsSharer) -> impl Fn(JsValue) -> SharingError + '_ {
    move |e| SharingError::Engine(carry(s.engine(), e))
}

/// `sealGroupName(s, to, groupId, name)`: a Promise of the sealed name.
#[wasm_bindgen(js_name = "groups__sealGroupName")]
pub fn seal_group_name(
    s: &JsValue,
    to: &JsValue,
    group_id: String,
    name: String,
) -> js_sys::Promise {
    let to =
        (|| Ok::<_, JsValue>((text(to, "publicKey")?, get(to, "kemPublicKey")?.as_string())))();
    on_s(s, JsValue::UNDEFINED, |e, api| async move {
        let (pk, kem) = to.map_err(|err| api.keep(err))?;
        Ok(groups::seal_group_name(&e, &pk, kem.as_deref(), &group_id, &name)?.into())
    })
}

/// `openGroupName(s, sealed, from, groupId)`: a Promise of the name or `null`.
#[wasm_bindgen(js_name = "groups__openGroupName")]
pub fn open_group_name(
    s: &JsValue,
    sealed: String,
    from: &JsValue,
    group_id: String,
) -> js_sys::Promise {
    let from = text(from, "publicKey");
    on_s(s, JsValue::UNDEFINED, |e, api| async move {
        let from = from.map_err(|err| api.keep(err))?;
        Ok(groups::open_group_name(&e, &sealed, &from, &group_id)
            .map_or(JsValue::NULL, JsValue::from))
    })
}

/// `{ ...o }` without `drop`, with `name` set (`null` for none).
fn with_name(o: &JsValue, drop: &[&str], name: Option<String>) -> Result<JsValue, JsValue> {
    let out = js_sys::Object::assign(&js_sys::Object::new(), &o.clone().into());
    for key in drop {
        js_sys::Reflect::delete_property(&out, &(*key).into())?;
    }
    js_sys::Reflect::set(
        &out,
        &"name".into(),
        &name.map_or(JsValue::NULL, JsValue::from),
    )?;
    Ok(out.into())
}

/// `readGroups(s, res)`: a Promise of `{ groups, invitations, requests }`, the response's own
/// objects with their names opened.
#[wasm_bindgen(js_name = "groups__readGroups")]
pub fn read_groups(s: &JsValue, res: &JsValue) -> js_sys::Promise {
    let res = res.clone();
    on_s(s, JsValue::UNDEFINED, |e, api| async move {
        let keep = |err| api.keep(err);
        let groups_js = items(&get(&res, "groups").map_err(keep)?).map_err(keep)?;
        let invites_js = items(&get(&res, "invites").map_err(keep)?).map_err(keep)?;
        let parsed = GroupsResponse {
            groups: groups_js
                .iter()
                .map(group_in)
                .collect::<Result<_, _>>()
                .map_err(keep)?,
            invites: invites_js
                .iter()
                .map(invite_in)
                .collect::<Result<_, _>>()
                .map_err(keep)?,
            requests: Vec::new(),
        };
        let names = groups::read_groups(&e, &parsed);
        let groups = js_sys::Array::new();
        for (g, name) in groups_js.iter().zip(names.groups) {
            groups.push(&with_name(g, &["sealed", "sealedBy"], name).map_err(keep)?);
        }
        let invitations = js_sys::Array::new();
        for (i, name) in invites_js.iter().zip(names.invitations) {
            invitations.push(&with_name(i, &[], name).map_err(keep)?);
        }
        let requests = get(&res, "requests").map_err(keep)?;
        let requests = if nullish(&requests) {
            js_sys::Array::new().into()
        } else {
            requests
        };
        object(&[
            ("groups", groups.into()),
            ("invitations", invitations.into()),
            ("requests", requests),
        ])
        .map_err(keep)
    })
}

/// `createGroup(s, api, name)`: a Promise of the new group's ID.
#[wasm_bindgen(js_name = "groups__createGroup")]
pub fn create_group(s: &JsValue, api: JsValue, name: String) -> js_sys::Promise {
    on_s(s, api, |e, api| async move {
        Ok(groups::create_group(&e, api.as_ref(), &name).await?.into())
    })
}

/// `renameGroup(s, api, group, name)`
#[wasm_bindgen(js_name = "groups__renameGroup")]
pub fn rename_group(s: &JsValue, api: JsValue, group: &JsValue, name: String) -> js_sys::Promise {
    let group = group_in(group);
    on_s(s, api, |e, api| async move {
        let group = group.map_err(|err| api.keep(err))?;
        groups::rename_group(&e, api.as_ref(), &group, &name).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `inviteToGroup(s, api, lists, group, user)`
#[wasm_bindgen(js_name = "groups__inviteToGroup")]
pub fn invite_to_group(
    s: &JsValue,
    api: JsValue,
    lists: &JsValue,
    group: &JsValue,
    user: &JsValue,
) -> js_sys::Promise {
    let args = (|| {
        Ok::<_, JsValue>((
            lists_in(lists)?.0,
            group_in(group)?,
            name_of(group)?,
            user_in(user)?,
        ))
    })();
    on_sharer(s, api, |s, api| async move {
        let (lists, group, name, user) = args.map_err(bad(&s))?;
        groups::invite_to_group(&*s, api.as_ref(), &lists, &group, name.as_deref(), &user).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `acceptGroupInvitation(s, api, invitation, verified, trusted?)`: a Promise of false when the
/// invitation is gone.
#[wasm_bindgen(js_name = "groups__acceptGroupInvitation")]
pub fn accept_group_invitation(
    s: &JsValue,
    api: JsValue,
    invitation: &JsValue,
    verified: bool,
    trusted: Option<String>,
) -> js_sys::Promise {
    let invitation = invite_in(invitation);
    on_s(s, api, move |e, api| async move {
        let invitation = invitation.map_err(|err| api.keep(err))?;
        Ok(groups::accept_group_invitation(
            &e,
            api.as_ref(),
            &invitation,
            verified,
            trusted.as_deref(),
        )
        .await?
        .into())
    })
}

/// `shareWithGroup(s, api, lists, list, group, role?)`: a Promise of how many were invited.
#[wasm_bindgen(js_name = "groups__shareWithGroup")]
pub fn share_with_group(
    s: &JsValue,
    api: JsValue,
    lists: &JsValue,
    list: &JsValue,
    group: &JsValue,
    role: &JsValue,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, list_in(list)?, group_in(group)?)))();
    let role = role_in(role);
    on_sharer(s, api, move |s, api| async move {
        let (lists, list, group) = args.map_err(bad(&s))?;
        let n = groups::share_with_group(&*s, api.as_ref(), &lists, &list, &group, role).await?;
        Ok(n.into())
    })
}

/// `setGroupRole(s, api, lists, listId, group, role)`
#[wasm_bindgen(js_name = "groups__setGroupRole")]
pub fn set_group_role(
    s: &JsValue,
    api: JsValue,
    lists: &JsValue,
    list_id: String,
    group: &JsValue,
    role: &JsValue,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, group_in(group)?)))();
    let role = role_in(role).unwrap_or(SpaceRole::Viewer);
    on_sharer(s, api, move |s, api| async move {
        let (lists, group) = args.map_err(bad(&s))?;
        groups::set_group_role(&*s, api.as_ref(), &lists, &list_id, &group, role).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `keepGroupsInStep(s, api, lists, groups)`: a Promise of how many were invited.
#[wasm_bindgen(js_name = "groups__keepGroupsInStep")]
pub fn keep_groups_in_step(
    s: &JsValue,
    api: JsValue,
    lists: &JsValue,
    groups: &JsValue,
) -> js_sys::Promise {
    let args = (|| {
        let groups = items(groups)?
            .iter()
            .map(group_in)
            .collect::<Result<Vec<_>, _>>()?;
        Ok::<_, JsValue>((lists_in(lists)?.0, groups))
    })();
    on_sharer(s, api, |s, api| async move {
        let (lists, gs) = args.map_err(bad(&s))?;
        let n = groups::keep_groups_in_step(&*s, api.as_ref(), &lists, &gs).await?;
        Ok(n.into())
    })
}

/// A list of strings as JS.
fn strings_out(v: &[String]) -> JsValue {
    let out = js_sys::Array::new();
    for s in v {
        out.push(&s.as_str().into());
    }
    out.into()
}

/// `leaveGroup(s, api, lists, group, handOver)`: a Promise of the lists kept.
#[wasm_bindgen(js_name = "groups__leaveGroup")]
pub fn leave_group(
    s: &JsValue,
    api: JsValue,
    lists: &JsValue,
    group: &JsValue,
    hand_over: &JsValue,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, group_in(group)?, strings(hand_over)?)))();
    on_sharer(s, api, |s, api| async move {
        let (lists, group, hand_over) = args.map_err(bad(&s))?;
        let kept = groups::leave_group(&*s, api.as_ref(), &lists, &group, &hand_over).await?;
        Ok(strings_out(&kept))
    })
}

/// `ownedInGroup(s, group)`: a Promise of the lists' IDs.
#[wasm_bindgen(js_name = "groups__ownedInGroup")]
pub fn owned_in_group(s: &JsValue, group: &JsValue) -> js_sys::Promise {
    let group = group_in(group);
    on_sharer(s, JsValue::UNDEFINED, |s, _| async move {
        let group = group.map_err(bad(&s))?;
        Ok(strings_out(&groups::owned_in_group(&*s, &group).await?))
    })
}

/// `invitePendingToGroup(s, api, group, email, locale?)`: a Promise of what the API answered.
#[wasm_bindgen(js_name = "groups__invitePendingToGroup")]
pub fn invite_pending_to_group(
    s: &JsValue,
    api: JsValue,
    group: &JsValue,
    email: String,
    locale: &JsValue,
) -> js_sys::Promise {
    let group = text(group, "id");
    let locale = locale.as_string();
    on_s(s, api, |e, api| async move {
        let group = group.map_err(|err| api.keep(err))?;
        let answer = groups::invite_pending_to_group(
            &e,
            api.as_ref(),
            &group,
            &email,
            locale.as_deref(),
            host::now(),
        )
        .await?;
        Ok(answer)
    })
}

/// `withdrawPendingFromGroup(s, api, group, pending)`
#[wasm_bindgen(js_name = "groups__withdrawPendingFromGroup")]
pub fn withdraw_pending_from_group(
    s: &JsValue,
    api: JsValue,
    group: &JsValue,
    pending: &JsValue,
) -> js_sys::Promise {
    let args = (|| {
        Ok::<_, JsValue>((
            text(group, "id")?,
            text(pending, "id")?,
            text(pending, "email")?,
        ))
    })();
    on_s(s, api, |e, api| async move {
        let (group, id, email) = args.map_err(|err| api.keep(err))?;
        groups::withdraw_pending_from_group(&e, api.as_ref(), &group, &id, &email).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `now` as ms: the host's clock when `undefined`.
fn ms_in(now: &JsValue) -> Result<f64, JsValue> {
    #[expect(clippy::cast_precision_loss, reason = "times in ms stay below 2^53")]
    Ok(now_in(now)? as f64)
}

/// `completePendingGroupInvites(s, api, lists, groups, now?)`: a Promise of how many went out.
#[wasm_bindgen(js_name = "groups__completePendingGroupInvites")]
pub fn complete_pending_group_invites(
    s: &JsValue,
    api: JsValue,
    lists: &JsValue,
    groups: &JsValue,
    now: &JsValue,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, groups_in(groups)?, ms_in(now)?)))();
    on_sharer(s, api, |s, api| async move {
        let (lists, gs, now) = args.map_err(bad(&s))?;
        let n = groups::complete_pending_group_invites(&*s, api.as_ref(), &lists, &gs, now).await;
        Ok(n.into())
    })
}

/// `acceptGroupRequest(api, s, request, now?, trusted?)`
#[wasm_bindgen(js_name = "groups__acceptGroupRequest")]
pub fn accept_group_request(
    api: JsValue,
    s: &JsValue,
    request: &JsValue,
    now: &JsValue,
    trusted: Option<String>,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((request_in(request)?, ms_in(now)?)))();
    on_s(s, api, |e, api| async move {
        let (request, now) = args.map_err(|err| api.keep(err))?;
        Ok(
            groups::accept_group_request(api.as_ref(), &e, &request, now, trusted.as_deref())
                .await?
                .into(),
        )
    })
}

/// `expectedGroupInvitation(s, invitation, now?)`: only a `name` of `null` counts as none.
#[wasm_bindgen(js_name = "groups__expectedGroupInvitation")]
pub fn expected_group_invitation(
    s: &JsValue,
    invitation: &JsValue,
    now: &JsValue,
) -> js_sys::Promise {
    let args = (|| {
        let name = get(invitation, "name")?;
        let name = (!name.is_null()).then(|| name.as_string().unwrap_or_default());
        Ok::<_, JsValue>((invite_in(invitation)?, name, now_in(now)?))
    })();
    on_s(s, JsValue::UNDEFINED, |e, api| async move {
        let (invitation, name, now) = args.map_err(|err| api.keep(err))?;
        Ok(
            groups::expected_group_invitation(&e, &invitation, name.as_deref(), now)
                .await?
                .into(),
        )
    })
}

/// `joinExpectedGroup(s, api, invitation)`
#[wasm_bindgen(js_name = "groups__joinExpectedGroup")]
pub fn join_expected_group(s: &JsValue, api: JsValue, invitation: &JsValue) -> js_sys::Promise {
    let invitation = invite_in(invitation);
    on_s(s, api, |e, api| async move {
        let invitation = invitation.map_err(|err| api.keep(err))?;
        Ok(groups::join_expected_group(&e, api.as_ref(), &invitation)
            .await?
            .into())
    })
}

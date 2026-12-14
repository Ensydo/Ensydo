//! `forge.ts`, on `ensydo-kernel`'s `forge`.

use ensydo_kernel::forge::{self, InvalidUrl, REPO};
use wasm_bindgen::prelude::*;

use crate::convert::get;

/// `forge.ts` `releaseFile`
#[wasm_bindgen(js_name = "forge__releaseFile")]
#[must_use]
pub fn release_file(tag: &str, name: &str, repo: &JsValue) -> String {
    forge::release_file(tag, name, repo.as_string().as_deref().unwrap_or(REPO))
}

/// `forge.ts` `latestReleaseFile`
#[wasm_bindgen(js_name = "forge__latestReleaseFile")]
#[must_use]
pub fn latest_release_file(name: &str, repo: &JsValue) -> String {
    forge::latest_release_file(name, repo.as_string().as_deref().unwrap_or(REPO))
}

/// `forge.ts` `repoFile`: `options` is `{ edit?, repo? }` or `undefined`.
#[wasm_bindgen(js_name = "forge__repoFile")]
pub fn repo_file(path: &str, options: &JsValue) -> Result<String, JsValue> {
    let (mut edit, mut repo) = (false, None);
    if options.is_object() {
        edit = get(options, "edit")?.is_truthy();
        repo = get(options, "repo")?.as_string();
    }
    Ok(forge::repo_file(
        path,
        edit,
        repo.as_deref().unwrap_or(REPO),
    ))
}

/// A `string | URL` as its string (`String(value)`), the `TypeError` `new URL` throws otherwise.
fn url_string(repo: &JsValue) -> Result<String, JsValue> {
    if let Some(s) = repo.as_string() {
        return Ok(s);
    }
    if repo.is_null() || repo.is_undefined() {
        return Err(invalid());
    }
    Ok(String::from(js_sys::Object::from(repo.clone()).to_string()))
}

fn invalid() -> JsValue {
    js_sys::TypeError::new("Invalid URL").into()
}

fn url_error(_: InvalidUrl) -> JsValue {
    invalid()
}

/// `forge.ts` `isGithub`
#[wasm_bindgen(js_name = "forge__isGithub")]
pub fn is_github(repo: &JsValue) -> Result<bool, JsValue> {
    forge::is_github(&url_string(repo)?).map_err(url_error)
}

/// `forge.ts` `repoApi`
#[wasm_bindgen(js_name = "forge__repoApi")]
pub fn repo_api(repo: &JsValue) -> Result<String, JsValue> {
    forge::repo_api(&url_string(repo)?).map_err(url_error)
}

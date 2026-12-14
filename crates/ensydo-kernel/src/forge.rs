//! `forge.ts`: where Ensydo's code and releases live (GitHub), and the URLs built from it.
//! Tests: `packages/core/src/forge.test.ts` (on the shim).

/// `forge.ts` `REPO`: the repo's web page on GitHub.
pub const REPO: &str = "https://github.com/Ensydo/Ensydo";

/// `forge.ts` `releaseFile`: a file of the release with this tag.
#[must_use]
pub fn release_file(tag: &str, name: &str, repo: &str) -> String {
    format!("{repo}/releases/download/{tag}/{name}")
}

/// `forge.ts` `latestReleaseFile`: a file of the newest release.
#[must_use]
pub fn latest_release_file(name: &str, repo: &str) -> String {
    format!("{repo}/releases/latest/download/{name}")
}

/// `forge.ts` `repoFile`: a file or folder on main, to read or (`edit`) to change.
#[must_use]
pub fn repo_file(path: &str, edit: bool, repo: &str) -> String {
    let kind = if edit { "edit" } else { "blob" };
    format!("{repo}/{kind}/main/{path}")
}

/// What `new URL(s)` throws a `TypeError` for: `s` isn't an absolute URL.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
#[error("Invalid URL")]
pub struct InvalidUrl;

/// The parts of a URL `forge.ts` reads (`hostname`, `pathname`).
#[derive(Debug, PartialEq, Eq)]
pub struct UrlParts {
    /// `URL#hostname`: lower case, without userinfo and port.
    pub hostname: String,
    /// `URL#pathname`: up to `?` or `#`, `/` when a special scheme has none.
    pub pathname: String,
}

/// A minimal stand-in for the WHATWG `new URL(s)`, for the two parts `forge.ts` reads. A
/// scheme (`[A-Za-z][A-Za-z0-9+.-]*:`), then for special schemes (`http`, `https`, `ws`, `wss`,
/// `ftp`, `file`) the slashes (or backslashes) and an authority up to the first `/`, `\`, `?` or
/// `#`, whose userinfo (up to the last `@`) and `:port` are dropped; the hostname is lower-cased.
/// Gaps: no IDNA, no percent-encoding or decoding, no dot-segment removal, no host validation.
///
/// # Errors
/// [`InvalidUrl`] when `s` has no scheme (or a special scheme has no host).
pub fn parse_url(s: &str) -> Result<UrlParts, InvalidUrl> {
    let s: String = s
        .trim_matches(|c: char| c <= ' ')
        .chars()
        .filter(|c| !matches!(c, '\t' | '\n' | '\r'))
        .collect();
    let Some((scheme, rest)) = s.split_once(':') else {
        return Err(InvalidUrl);
    };
    let mut chars = scheme.chars();
    let valid = chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'));
    if !valid {
        return Err(InvalidUrl);
    }
    let special = matches!(
        scheme.to_ascii_lowercase().as_str(),
        "http" | "https" | "ws" | "wss" | "ftp" | "file"
    );
    let is_slash = |c: char| {
        if special {
            matches!(c, '/' | '\\')
        } else {
            c == '/'
        }
    };
    let after = if special {
        rest.trim_start_matches(is_slash)
    } else {
        rest.strip_prefix("//").unwrap_or(rest)
    };
    let has_authority = special || rest.starts_with("//");
    let (host, path) = if has_authority {
        let end = after
            .find(|c: char| matches!(c, '/' | '?' | '#') || (special && c == '\\'))
            .unwrap_or(after.len());
        after.split_at_checked(end).unwrap_or((after, ""))
    } else {
        ("", after)
    };
    let host = host.rsplit_once('@').map_or(host, |(_, h)| h);
    let host = if host.starts_with('[') {
        host.find(']').and_then(|i| host.get(..=i)).unwrap_or(host)
    } else {
        host.split(':').next().unwrap_or(host)
    };
    if special && host.is_empty() && !scheme.eq_ignore_ascii_case("file") {
        return Err(InvalidUrl);
    }
    let path = path.split(['?', '#']).next().unwrap_or("");
    let path = if special {
        path.replace('\\', "/")
    } else {
        path.to_owned()
    };
    let pathname = if path.is_empty() && special {
        "/".to_owned()
    } else {
        path
    };
    Ok(UrlParts {
        hostname: host.to_lowercase(),
        pathname,
    })
}

/// `forge.ts` `isGithub`: whether a repo's web URL is on GitHub.
///
/// # Errors
/// [`InvalidUrl`], as `new URL` throws.
pub fn is_github(repo: &str) -> Result<bool, InvalidUrl> {
    Ok(parse_url(repo)?.hostname == "github.com")
}

/// `forge.ts` `repoApi`: the repo's API base on api.github.com
/// (`https://github.com/owner/repo` → `https://api.github.com/repos/owner/repo`).
///
/// # Errors
/// [`InvalidUrl`], as `new URL` throws.
pub fn repo_api(repo: &str) -> Result<String, InvalidUrl> {
    let path = parse_url(repo)?.pathname;
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    Ok(format!("https://api.github.com/repos{path}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn points_at_the_github_repo() {
        assert_eq!(REPO, "https://github.com/Ensydo/Ensydo");
    }

    #[test]
    fn spells_release_files_files_on_main_and_the_api_as_github_does() {
        assert_eq!(
            release_file("extension", "x.zip", REPO),
            "https://github.com/Ensydo/Ensydo/releases/download/extension/x.zip"
        );
        assert_eq!(
            latest_release_file("ensydo.mjs", REPO),
            "https://github.com/Ensydo/Ensydo/releases/latest/download/ensydo.mjs"
        );
        assert_eq!(
            repo_api(REPO).as_deref(),
            Ok("https://api.github.com/repos/Ensydo/Ensydo")
        );
        assert_eq!(
            repo_api("https://github.com/o/r.git/").as_deref(),
            Ok("https://api.github.com/repos/o/r")
        );
        assert_eq!(
            repo_file("docs/", false, REPO),
            "https://github.com/Ensydo/Ensydo/blob/main/docs/"
        );
        assert_eq!(
            repo_file("apps/site/", true, REPO),
            "https://github.com/Ensydo/Ensydo/edit/main/apps/site/"
        );
    }

    #[test]
    fn tells_github_repos_from_others() {
        assert_eq!(is_github("https://GitHub.com/a/b"), Ok(true));
        assert_eq!(is_github("https://github.com.evil.example/a/b"), Ok(false));
        assert_eq!(is_github("https://code.example/a/b"), Ok(false));
        assert_eq!(is_github("https://u:p@github.com:443/a?x#y"), Ok(true));
    }

    #[test]
    fn splits_urls() {
        let p = parse_url("HTTPS://Example.COM:8080").unwrap();
        assert_eq!(
            (p.hostname.as_str(), p.pathname.as_str()),
            ("example.com", "/")
        );
        let p = parse_url("mailto:a@b.c").unwrap();
        assert_eq!((p.hostname.as_str(), p.pathname.as_str()), ("", "a@b.c"));
        assert_eq!(parse_url("github.com/a/b"), Err(InvalidUrl));
        assert_eq!(parse_url("not a url"), Err(InvalidUrl));
        assert_eq!(parse_url("https://"), Err(InvalidUrl));
    }
}

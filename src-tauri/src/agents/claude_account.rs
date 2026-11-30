//! The Claude account a terminal's Claude is logged in to: `oauthAccount` in
//! its `.claude.json`, which `/login` rewrites. Claude's status line names no
//! account, so its plan limits are told apart by this: an opaque id, a hash of
//! the account's and its organization's ids, never the ids, the e-mail or a
//! token, and never logged.

use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use serde::Deserialize;

use crate::sync::lock;

/// Only the fields read: the file holds every project's history.
#[derive(Deserialize)]
struct ClaudeJson {
    #[serde(rename = "oauthAccount", default)]
    oauth_account: Option<OauthAccount>,
}

#[derive(Deserialize)]
struct OauthAccount {
    #[serde(rename = "accountUuid", default)]
    account_uuid: Option<String>,
    #[serde(rename = "organizationUuid", default)]
    organization_uuid: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
enum Read {
    Account(String),
    LoggedOut,
    /// Claude rewrites the file all the time: a read cut short is no logout.
    Unreadable,
}

fn read(bytes: &[u8]) -> Read {
    // Notepad saves with a byte order mark.
    let bytes = bytes.strip_prefix("\u{feff}".as_bytes()).unwrap_or(bytes);
    let Ok(file) = serde_json::from_slice::<ClaudeJson>(bytes) else {
        return Read::Unreadable;
    };
    let Some(account) = file.oauth_account else {
        return Read::LoggedOut;
    };
    match account.account_uuid.filter(|id| !id.is_empty()) {
        // The same login in another organization has limits of its own.
        Some(id) => Read::Account(opaque(&id, account.organization_uuid.as_deref())),
        None => Read::LoggedOut,
    }
}

/// Stable within a build, which is enough for ids kept in memory.
fn opaque(account: &str, organization: Option<&str>) -> String {
    let mut hasher = DefaultHasher::new();
    (account, "\0", organization.unwrap_or_default()).hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

struct Cached {
    /// The file's modification time and length when it was read.
    stamp: (SystemTime, u64),
    id: Option<String>,
}

/// The account of each `.claude.json`, read again only when the file changed.
#[derive(Default)]
pub struct AccountCache {
    files: Mutex<HashMap<PathBuf, Cached>>,
}

impl AccountCache {
    /// The account `claude_json` is logged in to now; none when it names none.
    /// A file that cannot be read keeps the account read before.
    pub fn account(&self, claude_json: &Path) -> Option<String> {
        let known =
            |files: &HashMap<PathBuf, Cached>| files.get(claude_json).and_then(|c| c.id.clone());
        let meta = match std::fs::metadata(claude_json) {
            Ok(meta) => meta,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                lock(&self.files).remove(claude_json);
                return None;
            }
            Err(_) => return known(&lock(&self.files)),
        };
        let Ok(modified) = meta.modified() else {
            return known(&lock(&self.files));
        };
        let stamp = (modified, meta.len());
        {
            let files = lock(&self.files);
            if let Some(cached) = files.get(claude_json).filter(|c| c.stamp == stamp) {
                return cached.id.clone();
            }
        }
        let id = match std::fs::read(claude_json).map(|bytes| read(&bytes)) {
            Ok(Read::Account(id)) => Some(id),
            Ok(Read::LoggedOut) => None,
            // Read again next time: the stamp stays as it was.
            Ok(Read::Unreadable) | Err(_) => return known(&lock(&self.files)),
        };
        lock(&self.files).insert(
            claude_json.to_path_buf(),
            Cached {
                stamp,
                id: id.clone(),
            },
        );
        id
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACCOUNT: &str = "5f0c1e2a-0000-4000-8000-00000000a001";
    const ORG: &str = "7a3d9b4c-0000-4000-8000-00000000b002";

    fn claude_json(account: &str, org: &str) -> String {
        format!(
            r#"{{"numStartups":3,"oauthAccount":{{"accountUuid":"{account}","emailAddress":"someone@example.com","organizationUuid":"{org}"}},"projects":{{}}}}"#
        )
    }

    fn id(text: &str) -> Option<String> {
        match read(text.as_bytes()) {
            Read::Account(id) => Some(id),
            _ => None,
        }
    }

    #[test]
    fn an_account_gives_an_opaque_id() {
        let id = id(&claude_json(ACCOUNT, ORG)).unwrap();
        assert!(
            !id.contains(ACCOUNT) && !id.contains(ORG) && !id.contains('@'),
            "the id holds the account, the organization or an email"
        );
        assert_eq!(Some(id), self::id(&claude_json(ACCOUNT, ORG)));
    }

    #[test]
    fn the_same_login_in_another_organization_is_another_account() {
        let other = "7a3d9b4c-0000-4000-8000-00000000b003";
        assert_ne!(
            id(&claude_json(ACCOUNT, ORG)),
            id(&claude_json(ACCOUNT, other))
        );
        let without_org = format!(r#"{{"oauthAccount":{{"accountUuid":"{ACCOUNT}"}}}}"#);
        assert!(id(&without_org).is_some());
        assert_ne!(id(&without_org), id(&claude_json(ACCOUNT, ORG)));
    }

    #[test]
    fn no_account_is_a_logout_and_a_cut_file_is_unreadable() {
        assert_eq!(read(br#"{"numStartups":3}"#), Read::LoggedOut);
        assert_eq!(
            read(br#"{"oauthAccount":{"accountUuid":""}}"#),
            Read::LoggedOut
        );
        assert_eq!(read(br#"{"oauthAccount":{"accou"#), Read::Unreadable);
        assert_eq!(read(b""), Read::Unreadable);
    }

    #[test]
    fn reads_a_file_with_a_byte_order_mark() {
        let text = format!("\u{feff}{}", claude_json(ACCOUNT, ORG));
        assert_eq!(id(&text), id(&claude_json(ACCOUNT, ORG)));
        assert!(id(&text).is_some());
    }

    #[test]
    fn follows_a_login_and_keeps_the_account_through_a_cut_read() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(".claude.json");
        let cache = AccountCache::default();
        assert_eq!(cache.account(&file), None);
        std::fs::write(&file, claude_json(ACCOUNT, ORG)).unwrap();
        let first = cache.account(&file).unwrap();
        assert_eq!(cache.account(&file).as_ref(), Some(&first));
        // `/login` to another account: a longer file, so the stamp changes whatever the clock's resolution.
        let other = "5f0c1e2a-0000-4000-8000-00000000a001ff";
        std::fs::write(&file, claude_json(other, ORG)).unwrap();
        let second = cache.account(&file).unwrap();
        assert_ne!(second, first);
        // Read while Claude writes it: the account stays.
        std::fs::write(&file, r#"{"oauthAccount":{"accou"#).unwrap();
        assert_eq!(cache.account(&file).as_ref(), Some(&second));
        std::fs::write(&file, r#"{"numStartups":3}"#).unwrap();
        assert_eq!(cache.account(&file), None);
        std::fs::write(&file, claude_json(ACCOUNT, ORG)).unwrap();
        assert_eq!(cache.account(&file).as_ref(), Some(&first));
        std::fs::remove_file(&file).unwrap();
        assert_eq!(cache.account(&file), None);
    }
}

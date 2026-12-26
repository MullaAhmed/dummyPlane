//! The whole app's page for a browser (`/app/`): `app.html` of the app's own build, and what it asks for. The window's
//! own page (`index.html`), which would run the app a second time, and the widget's are never served.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use tauri::AppHandle;

use super::super::bundle;
use crate::sync::lock;

const PAGE: &str = "app.html";

type Small = Arc<OnceLock<Option<Arc<Vec<u8>>>>>;
type Read = Box<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;

pub struct Built {
    /// By their path in the build, `/` between its parts: known by these exact names alone, as `bundle::Files`.
    names: HashSet<String>,
    read: Read,
    /// Each file gzipped, once asked for.
    small: Mutex<HashMap<String, Small>>,
}

/// Whether a file of the build is the page's or one it may ask for.
fn served(name: &str) -> bool {
    name == PAGE
        || name == "favicon.svg"
        || name.starts_with("assets/")
        || name.starts_with("fonts/")
}

impl Built {
    pub fn new(names: impl Iterator<Item = String>, read: Read) -> Self {
        Self {
            names: names.filter(|name| served(name)).collect(),
            read,
            small: Mutex::default(),
        }
    }

    /// Those inside the program; in a dev run, which holds none, those last built on disk.
    pub fn of(app: &AppHandle) -> Self {
        let resolver = app.asset_resolver();
        let mut names: Vec<String> = resolver
            .iter()
            .map(|(name, _)| name.trim_start_matches('/').to_string())
            .collect();
        if cfg!(debug_assertions) && names.is_empty() {
            let dist = Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist");
            names = bundle::Files::of(&dist).names().map(String::from).collect();
        }
        Self::new(
            names.into_iter(),
            Box::new(move |name| resolver.get(name.to_string()).map(|asset| asset.bytes)),
        )
    }

    /// The page, as built. None in a build that has none.
    pub fn page(&self) -> Option<Vec<u8>> {
        self.plain(PAGE)
    }

    /// Whether `name` is a file the page may ask for.
    pub fn has(&self, name: &str) -> bool {
        name != PAGE && self.names.contains(name)
    }

    pub fn plain(&self, name: &str) -> Option<Vec<u8>> {
        self.names
            .contains(name)
            .then(|| (self.read)(name))
            .flatten()
    }

    /// The file gzipped, when that makes it smaller.
    pub fn small(&self, name: &str) -> Option<Arc<Vec<u8>>> {
        if !self.has(name) || !bundle::packs(Path::new(name)) {
            return None;
        }
        let one = lock(&self.small)
            .entry(name.to_string())
            .or_default()
            .clone();
        one.get_or_init(|| bundle::smaller(&(self.read)(name)?))
            .clone()
    }
}

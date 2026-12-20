//! The project's Library (`crate::library`), for the user's own screens: its list, sharing one of their items, taking one
//! out, an export, and bringing one in. No agent tool calls any of these, and nothing here approves anything (`super::approval` does).

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use super::notes::{blocking, project_root};
use crate::agents::extensions::{self, Places};
use crate::db::Db;
use crate::error::AppResult;
use crate::library::acts::{self, Chosen, Shared};
use crate::library::approvals::Approvals;
use crate::library::bring::{self, Brought, Looked};
use crate::library::copy::{self, Copied};
use crate::library::parts::At;
use crate::library::share::{Notes, Own};
use crate::library::shelf::{Item, Shelf};
use crate::library::{ItemRef, Kind, before, waiting};

/// The profile folder of an account, checked; none: the default account.
fn profile_of(config_dir: Option<&str>) -> AppResult<Option<PathBuf>> {
    config_dir.map(crate::accounts::checked_dir).transpose()
}

/// Claude's places in the project's folder; none when there is no home folder to look in.
fn places_of(root: &Path, profile: Option<&Path>) -> Option<Places> {
    Places::of(root, profile)
}

/// What a file would hold, and what is said about it.
#[derive(Debug, Serialize)]
pub struct Preview {
    /// None when it cannot be made: `notes.refused` says why.
    pub text: Option<String>,
    pub notes: Notes,
}

/// What an export would hold.
#[derive(Debug, Serialize)]
pub struct ExportPreview {
    pub items: Vec<ItemRef>,
    pub notes: Notes,
    /// Its size in bytes; none when something is refused, or nothing was chosen.
    pub size: Option<usize>,
}

/// Every item of the project's Library, by kind then key.
#[tauri::command]
pub async fn library_list(
    app: AppHandle,
    db: State<'_, Db>,
    project_id: String,
    config_dir: Option<String>,
) -> AppResult<Vec<Item>> {
    let root = project_root(&db, &project_id)?;
    let profile = profile_of(config_dir.as_deref())?;
    blocking(move || {
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        before::settle(&approvals, &db, &project_id);
        let (known, _) = approvals.of(&db, &project_id);
        let places = places_of(&root, profile.as_deref());
        let version = |id: &str| extensions::installed_version(places.as_ref()?, id);
        let mut items = Shelf::new(At {
            project: &root,
            folder: &root,
            installed: &version,
        })
        .list();
        // What this PC has is read only when an item asks for something of it.
        if let Some(places) = places
            .as_ref()
            .filter(|_| items.iter().any(|item| !item.needs.is_empty()))
        {
            let installed = extensions::list(places);
            for item in &mut items {
                item.on_this_pc(&installed);
            }
        }
        for item in &mut items {
            item.approval = waiting::approval(item, &known);
        }
        Ok(items)
    })
    .await
}

/// What sharing one of the user's own would write. Nothing is written.
#[tauri::command]
pub async fn library_share_preview(
    db: State<'_, Db>,
    project_id: String,
    own: Own,
) -> AppResult<Preview> {
    let root = project_root(&db, &project_id)?;
    blocking(move || {
        let places = places_of(&root, None);
        let version = |id: &str| extensions::installed_version(places.as_ref()?, id);
        let (text, notes) = acts::preview(&root, &own, &version);
        Ok(Preview { text, notes })
    })
    .await
}

/// Writes one of the user's own into the project's Library, if the file there still has the digest `expected` (none: there
/// is none).
#[tauri::command]
pub async fn library_share(
    db: State<'_, Db>,
    project_id: String,
    own: Own,
    expected: Option<String>,
) -> AppResult<Shared> {
    let root = project_root(&db, &project_id)?;
    blocking(move || {
        let places = places_of(&root, None);
        let version = |id: &str| extensions::installed_version(places.as_ref()?, id);
        acts::share(&root, &own, expected.as_deref(), &version)
    })
    .await
}

/// Deletes the file of a shared preset, fleet type or plugin if it still has the digest `expected`; false: it has another.
#[tauri::command]
pub async fn library_unshare(
    db: State<'_, Db>,
    project_id: String,
    kind: Kind,
    key: String,
    expected: String,
) -> AppResult<bool> {
    let root = project_root(&db, &project_id)?;
    blocking(move || acts::unshare(&root, &ItemRef::new(kind, &key), &expected)).await
}

/// What an export of `chosen` would hold. Nothing is written.
#[tauri::command]
pub async fn library_export_preview(
    db: State<'_, Db>,
    project_id: String,
    chosen: Chosen,
) -> AppResult<ExportPreview> {
    let root = project_root(&db, &project_id)?;
    blocking(move || {
        let export = export_of(&root, &chosen)?;
        Ok(ExportPreview {
            items: export.items,
            notes: export.notes,
            size: export.bytes.map(|bytes| bytes.len()),
        })
    })
    .await
}

/// Writes an export of `chosen` to `path`, a `.json` file the user picked in the system's own dialog (which asks before it
/// replaces one). What was refused is in the answer's notes, and then nothing is written.
#[tauri::command]
pub async fn library_export(
    db: State<'_, Db>,
    project_id: String,
    chosen: Chosen,
    path: PathBuf,
) -> AppResult<ExportPreview> {
    let root = project_root(&db, &project_id)?;
    blocking(move || {
        let export = export_of(&root, &chosen)?;
        if let Some(bytes) = &export.bytes {
            acts::save_export(&path, bytes)?;
        }
        Ok(ExportPreview {
            items: export.items,
            notes: export.notes,
            size: export.bytes.map(|bytes| bytes.len()),
        })
    })
    .await
}

/// What the export at `path`, a file the user picked in the system's own dialog, would bring in. Nothing is written.
#[tauri::command]
pub async fn library_import_look(
    db: State<'_, Db>,
    project_id: String,
    path: PathBuf,
) -> AppResult<Looked> {
    let root = project_root(&db, &project_id)?;
    blocking(move || bring::look(&root, &bring::read_file(&path)?)).await
}

/// Writes the `chosen` items of that export, if it still is the one that was shown (`digest`). They wait for the user.
#[tauri::command]
pub async fn library_import(
    app: AppHandle,
    db: State<'_, Db>,
    project_id: String,
    path: PathBuf,
    digest: String,
    chosen: Vec<ItemRef>,
) -> AppResult<Brought> {
    let root = project_root(&db, &project_id)?;
    blocking(move || {
        // The first day approves what a project holds: over before anything comes in.
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        if !before::settle(&approvals, &db, &project_id) {
            return Err("dummyPlane could not read what you approved before, so nothing was brought in. Try again.".into());
        }
        bring::bring(&root, &bring::read_file(&path)?, &digest, &chosen)
    })
    .await
}

/// A shared preset or fleet type to copy among the user's own, while it is the version they approved (`fingerprint`, as
/// `library_list` gave it for the same `config_dir`); none else. Nothing is written.
#[tauri::command]
pub async fn library_copy(
    app: AppHandle,
    db: State<'_, Db>,
    project_id: String,
    item: ItemRef,
    fingerprint: String,
    config_dir: Option<String>,
) -> AppResult<Option<Copied>> {
    let root = project_root(&db, &project_id)?;
    let profile = profile_of(config_dir.as_deref())?;
    blocking(move || {
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        let (known, _) = approvals.of(&db, &project_id);
        let places = places_of(&root, profile.as_deref());
        let version = |id: &str| extensions::installed_version(places.as_ref()?, id);
        let shelf = Shelf::new(At {
            project: &root,
            folder: &root,
            installed: &version,
        });
        Ok(copy::of(&shelf, &known, &item, &fingerprint))
    })
    .await
}

fn export_of(root: &Path, chosen: &Chosen) -> Result<acts::Export, String> {
    let places = places_of(root, None);
    let version = |id: &str| extensions::installed_version(places.as_ref()?, id);
    acts::export(root, chosen, &version)
}

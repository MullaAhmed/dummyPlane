//! Agent presets (`agents::presets`): what a launch of one would go without.

use crate::agents::extensions::Places;
use crate::agents::presets::{self, Missing, PresetLaunch};
use crate::error::{AppError, AppResult};
use crate::pty::shell::which_locate;

/// What a Claude agent launched from `preset` in `cwd`, with this profile folder
/// (none: the default account), would go without: the launch's own reckoning
/// (`presets::for_claude`), read from the folder now. Nothing is written but
/// the preset's own temporary folder, when a carried server names `{tmp}`.
#[tauri::command]
pub async fn agent_preset_missing(
    cwd: String,
    config_dir: Option<String>,
    preset: PresetLaunch,
) -> AppResult<Vec<Missing>> {
    let profile = match config_dir.as_deref() {
        Some(dir) => Some(crate::accounts::checked_dir(dir)?),
        None => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let places = Places::of(std::path::Path::new(&cwd), profile.as_deref())
            .ok_or_else(|| AppError::NotFound("Claude config folder".into()))?;
        presets::for_claude(&preset, None, None, &places, &which_locate)
            .map(|applied| applied.missing)
            .map_err(AppError::InvalidInput)
    })
    .await
    .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
}

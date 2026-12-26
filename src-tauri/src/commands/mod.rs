pub mod accounts;
pub mod agents;
pub mod app;
pub mod approval;
pub mod background;
pub mod claude_sessions;
pub mod engine;
pub mod engine_remove;
pub mod fleet_types;
pub mod full_auto;
pub mod git;
pub mod github;
pub mod library;
pub mod memory;
pub mod mission;
pub mod model_proxy;
pub mod notes;
pub mod output_image;
pub mod paste;
pub mod plugins;
pub mod presets;
pub mod project;
pub mod pty;
pub mod repo;
pub mod review;
pub mod skills;
pub mod studio;
#[cfg(all(test, windows))]
mod test_support;
pub mod tokens;
pub mod workspace;

#[tauri::command]
pub fn ping() -> String {
    "pong".into()
}

// No window of its own when a release's uninstaller runs it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Run by the uninstaller (`nsis/hooks.nsh`) once the app is gone: removes what its engine downloaded, never the chats
//! (`agents/engine_remove.rs`). `dummyplane-engine-remove <identity> <local app data folder> <app data folder>`.
//! It always ends well and says nothing: an uninstall shows no error for a file in use, which stays.

#[path = "../agents/engine_remove.rs"]
mod engine_remove;

use std::path::Path;

fn main() {
    // A shell inside a chat of the engine, or of Claude Code, is not the uninstaller.
    if ["T3CODE_THREAD_ID", "CLAUDECODE"]
        .iter()
        .any(|name| std::env::var_os(name).is_some())
    {
        return;
    }
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let [identity, local, data] = args.as_slice() else {
        return;
    };
    let (local, data) = (Path::new(local), Path::new(data));
    if identity
        .to_str()
        .is_some_and(|identity| engine_remove::are_the_apps(identity, local, data))
    {
        engine_remove::remove_downloads(local, data);
    }
}

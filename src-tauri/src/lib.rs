mod accounts;
mod agents;
mod app_mark;
mod background;
mod browser;
mod chat_client;
mod commands;
mod db;
mod error;
mod git;
mod github;
mod library;
mod links;
mod local_path;
mod logging;
mod memory;
mod mission;
mod notes;
mod peer;
mod power;
mod process;
mod pty;
mod repo;
mod review;
mod skills;
mod studio;
mod sync;
mod t3_home;
mod tickets;
mod toasts;
mod tokens;
mod vault;
mod widget;
mod worktrees;

use std::time::Duration;

use tauri::{AppHandle, Manager, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use db::Db;
use pty::PtyManager;

/// Changed scrollbacks are written to SQLite every 10 s.
const SCROLLBACK_FLUSH_INTERVAL: Duration = Duration::from_secs(10);

/// The built-in browser's check: its own window and control port, driving the real host, guard proxy and commands.
/// A dev tool (`cargo run -j 4 --features bridge-check --bin bridge-check`), off by default and never in a release.
#[cfg(all(windows, feature = "bridge-check"))]
pub fn bridge_check() {
    if let Ok(how) = std::env::var("DP_HIDE") {
        return background::check::run(how);
    }
    chat_client::app_bridge::check::run();
}

/// A dev tool (`cargo run -j 4 --features browser-check --bin browser-check`), off by default and never in a release.
#[cfg(all(windows, feature = "browser-check"))]
pub fn browser_check() {
    browser::check::main();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    logging::install_panic_hook();
    let app = tauri::Builder::default()
        // Before everything: a second launch must exit before it touches the
        // log or the database, which two instances would corrupt.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // Back to the running window. It may be a click on a notification already in the Action Center: Windows
            // starts the app again, without saying which notification.
            background::second_start(app, &args);
            // A link Windows handed to a second launch (`dummyplane://open?url=…`) goes to this one.
            links::hand_over(app, &args);
        }))
        // Next: the other plugins and the setup can already write to the log.
        .plugin(logging::plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .manage(PtyManager::default())
        .manage(power::KeepAwake::default())
        .manage(widget::WidgetState::default())
        .manage(background::KeepRunning::default())
        .manage(agents::engine::EngineState::default())
        .manage(chat_client::ChatClientState::default())
        .manage(chat_client::web_access::WebAccessState::default())
        .manage(links::PendingLinks::default())
        // The corner widget follows the main window: shown while it is minimized.
        .on_window_event(|window, event| {
            widget::on_window_event(window, event);
            // And a close of the main window hides it, where the person asked for that.
            background::on_window_event(window, event);
        })
        .setup(|app| {
            // Which copy of the app this is: what it leaves beside another's is marked with it, its worktrees with its
            // data folder. Before anything is swept.
            app_mark::we_are(&app.config().identifier);
            worktrees::safe::we_are(app.path().app_data_dir()?.to_string_lossy().into_owned());
            // Before the window, whose page asks for the engine as soon as it loads.
            app.manage(commands::engine::depot(app.handle())?);
            // Built here, not from the config, for what the config cannot say: the
            // page reads the clipboard without WebView2's prompt, since the radial
            // menu's Coller has no Ctrl+V to carry it; and, on Windows only, the
            // touchpad pinch reaches the page. wry ties WebView2's pinch to its zoom
            // keys: with both off, a pinch is dropped before the page sees it, so the
            // canvas never zooms. Both on, and the page keeps the window's own zoom
            // off itself (src/app/pageZoom.ts). Not on macOS, where the flag injects
            // a zoom script of Tauri's instead.
            let main = app
                .config()
                .app
                .windows
                .iter()
                .find(|window| window.label == "main")
                .ok_or("no window labelled main in tauri.conf.json")?;
            WebviewWindowBuilder::from_config(app.handle(), main)?
                .enable_clipboard_access()
                .zoom_hotkeys_enabled(cfg!(windows))
                .additional_browser_args(background::BROWSER_ARGS)
                // Shown by `background::start`, once the database says whether this start shows it.
                .visible(false)
                .build()?;
            // Hidden until the main window is minimized. Without it dummyPlane still runs.
            if let Err(error) = widget::build(app.handle()) {
                log::warn!("corner widget not built: {error}");
            }
            log::info!(
                "dummyPlane {} on {} {}",
                app.package_info().version,
                std::env::consts::OS,
                std::env::consts::ARCH
            );
            let path = app.path().app_data_dir()?.join("dummyplane.db");
            let db = match Db::open(&path) {
                Ok(db) => db,
                Err(err) => {
                    log::error!("base not opened: {err}");
                    // A blocking dialog with the file path, then stop. The one native
                    // alert left: without its database the interface cannot run to show its own.
                    let (title, message) = match db::newer_base_window(&path) {
                        Some(message) => (COULD_NOT_START.to_string(), message),
                        None => database_failure(&path, &err),
                    };
                    app.dialog()
                        .message(message)
                        .kind(MessageDialogKind::Error)
                        .title(title)
                        .blocking_show();
                    return Err(err.into());
                }
            };
            // Full auto is off at every start; each call it lets through reaches the window.
            commands::full_auto::listen(app.handle().clone());
            commands::skills::clear_deleted(&db);
            background::start(app.handle(), &db);
            app.manage(db);
            browser::init(app.handle());
            app.manage(library::approvals::Approvals::default());
            read_approvals(app.handle().clone());
            pty::env_path::refresh();
            spawn_scrollback_flusher(app.handle().clone());
            app.manage(agents::model_proxy::ModelProxy::open(
                &app.config().identifier,
                &app.path().app_data_dir()?,
            ));
            commands::agents::setup(app.handle())?;
            commands::pty::watch_shells(app.handle());
            commands::pty::watch_memory(app.handle());
            // The links this launch was given: the page takes them once it loads.
            links::hand_over(app.handle(), &std::env::args().collect::<Vec<_>>());
            links::claim_scheme();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            toasts::toast_register,
            toasts::toast_unregister,
            toasts::toast_state,
            toasts::toast_show,
            toasts::toast_remove,
            links::links_take,
            links::t3_home_environment_id,
            t3_home::t3_home_connect,
            t3_home::t3_home_state,
            t3_home::t3_home_ticket,
            commands::accounts::accounts_list,
            commands::accounts::account_add,
            commands::accounts::account_remove,
            commands::accounts::account_use,
            commands::app::open_log_dir,
            commands::app::open_data_dir,
            commands::app::diagnostics,
            commands::app::prepare_for_update,
            commands::background::import_background,
            commands::background::read_background,
            commands::background::remove_background,
            commands::model_proxy::model_proxy_state,
            commands::model_proxy::model_proxy_save,
            commands::model_proxy::model_proxy_turn,
            commands::model_proxy::model_proxy_forget,
            commands::model_proxy::model_proxy_test,
            commands::model_proxy::model_proxy_levels,
            commands::model_proxy::tools_signed_in,
            commands::engine::engine_start,
            chat_client::chat_client_open,
            chat_client::chat_client_gate_answer,
            chat_client::chat_client_available,
            chat_client::web_access::web_access_state,
            chat_client::web_access::web_access_start,
            chat_client::web_access::web_access_stop,
            chat_client::web_access::web_access_reach,
            chat_client::web_access::web_access_link,
            chat_client::web_access::web_access_forget,
            chat_client::web_access::web_access_say,
            chat_client::web_access::app_bridge_say,
            browser::commands::browser_native_available,
            browser::commands::browser_native_setting,
            browser::commands::browser_native_counters,
            browser::commands::browser_native_ticket,
            browser::commands::browser_native_frame_allowed,
            browser::commands::browser_native_set_setting,
            browser::commands::browser_native_open,
            browser::commands::browser_native_tabs,
            browser::commands::browser_native_close,
            browser::commands::browser_native_close_chat,
            browser::commands::browser_native_navigate,
            browser::commands::browser_native_history,
            browser::commands::browser_native_place,
            browser::commands::browser_native_focus,
            browser::commands::browser_native_picture,
            browser::commands::browser_native_pick,
            browser::commands::browser_native_pick_cancel,
            browser::commands::browser_native_dialog,
            browser::commands::browser_native_download,
            browser::commands::browser_native_auth_pending,
            browser::commands::browser_native_agent_tabs,
            browser::commands::browser_native_lock,
            browser::commands::browser_native_answer_auth,
            browser::commands::browser_native_cdp,
            browser::commands::browser_native_cdp_subscribe,
            agents::browser_guard::engine_browser_projects,
            commands::engine::engine_get,
            commands::engine::engine_prefetch,
            commands::engine::engine_restore_copy,
            commands::engine::engine_begin_anew,
            commands::engine::engine_missed_calls,
            commands::engine::engine_post_letter,
            commands::engine::engine_take_letters,
            commands::engine::engine_copy_missed,
            commands::engine::engine_bind_chat,
            commands::claude_sessions::claude_session_touch,
            commands::claude_sessions::claude_session_live,
            commands::claude_sessions::claude_terminal_session,
            commands::claude_sessions::claude_session_info,
            commands::claude_sessions::claude_session_turns,
            commands::claude_sessions::claude_sessions_list,
            commands::engine::engine_unbind_chat,
            commands::engine::engine_chat_kit,
            commands::engine::engine_write_kit,
            commands::engine::engine_turn_kit,
            commands::engine::engine_sweep_kits,
            commands::engine::engine_hold_chat,
            commands::full_auto::full_auto_scopes,
            commands::full_auto::full_auto_state,
            commands::full_auto::full_auto_turn_on,
            commands::full_auto::full_auto_turn_off,
            commands::output_image::read_output_image,
            commands::paste::save_pasted_image,
            commands::pty::pty_spawn,
            commands::pty::pty_attach,
            commands::pty::pty_write,
            commands::pty::pty_send_text,
            commands::pty::pty_interrupt,
            commands::pty::pty_resize,
            commands::pty::pty_kill,
            commands::pty::pty_list,
            commands::pty::set_agents_low_priority,
            commands::pty::get_scrollback,
            commands::pty::refresh_path,
            commands::pty::list_agents,
            commands::pty::list_ollama_models,
            commands::pty::npm_available,
            commands::pty::list_shells,
            commands::pty::agent_process_snapshot,
            commands::pty::agent_process_dismiss,
            commands::pty::agent_processes,
            commands::pty::agent_process_stop,
            commands::tokens::token_usage,
            commands::workspace::list_workspaces,
            commands::workspace::projects_of_nodes,
            commands::workspace::agent_nodes,
            commands::workspace::create_workspace,
            commands::workspace::rename_workspace,
            commands::workspace::delete_workspace,
            commands::workspace::close_workspace,
            commands::workspace::reopen_workspace,
            commands::workspace::list_closed_workspaces,
            commands::workspace::load_workspace,
            commands::workspace::save_scene,
            commands::workspace::save_files,
            commands::workspace::save_node,
            commands::workspace::get_setting,
            commands::workspace::set_setting,
            commands::workspace::keep_setting,
            commands::project::list_projects,
            commands::project::create_project,
            commands::project::rename_project,
            commands::project::relocate_project,
            commands::project::open_project,
            commands::project::delete_project,
            commands::workspace::set_workspace_pantheon,
            commands::workspace::set_workspace_folder,
            commands::git::git_status,
            commands::git::git_worktree,
            commands::repo::repo_state,
            commands::repo::repo_history,
            commands::repo::repo_commit,
            commands::repo::repo_discard,
            commands::repo::repo_push,
            commands::repo::repo_branches,
            commands::repo::repo_switch,
            commands::github::github_detect_repo,
            commands::github::github_list_issues,
            commands::github::github_list_project_items,
            commands::github::github_project_statuses,
            commands::github::github_create_issue,
            commands::github::github_set_issue_state,
            commands::github::github_move_project_item,
            commands::review::review_changes,
            commands::review::review_file_diff,
            commands::review::review_files,
            commands::review::review_read_file,
            commands::review::review_default_base,
            commands::studio::studio_tree,
            commands::studio::studio_read,
            commands::studio::studio_version,
            commands::studio::studio_write,
            commands::mission::mission_prepare,
            commands::mission::mission_add_agent,
            commands::mission::worktree_make,
            commands::mission::worktree_warm,
            commands::mission::worktree_warm_states,
            commands::mission::worktree_has_rust,
            commands::mission::worktree_clear_left_parts,
            commands::mission::mission_merge,
            commands::mission::mission_sync_agent,
            commands::mission::mission_probe,
            commands::mission::mission_commit_shared,
            commands::mission::mission_landing,
            commands::mission::mission_land,
            commands::mission::mission_cleanup,
            commands::mission::mission_leftovers,
            commands::mission::mission_clean_leftovers,
            commands::mission::mission_discard,
            commands::mission::mission_remove_agent,
            commands::mission::mission_backlog,
            commands::mission::mission_issues,
            commands::mission::mission_checks,
            commands::mission::set_keep_awake,
            commands::notes::notes_all,
            commands::notes::notes_read,
            commands::notes::notes_version,
            commands::notes::notes_write,
            commands::notes::notes_agent_list,
            commands::notes::notes_agent_read,
            commands::notes::notes_agent_version,
            commands::notes::notes_agent_write,
            commands::notes::notes_agent_delete,
            commands::notes::notes_remove,
            commands::approval::library_waiting,
            commands::approval::library_waiting_folders,
            commands::approval::library_approved,
            commands::approval::library_take_back,
            commands::approval::library_texts,
            commands::approval::library_origin,
            commands::approval::library_approve,
            commands::approval::library_start_without,
            commands::approval::library_save_file,
            commands::approval::library_save_skill,
            commands::approval::library_copy_skill,
            commands::approval::library_run_plugin,
            commands::library::library_list,
            commands::library::library_share_preview,
            commands::library::library_share,
            commands::library::library_unshare,
            commands::library::library_export_preview,
            commands::library::library_export,
            commands::library::library_import_look,
            commands::library::library_import,
            commands::library::library_copy,
            commands::skills::skills_list,
            commands::skills::skills_read,
            commands::skills::skills_write,
            commands::skills::skills_delete,
            commands::skills::skills_restore,
            commands::skills::skills_copy,
            commands::skills::skills_agent_list,
            commands::skills::skills_agent_read,
            commands::plugins::plugins_list,
            commands::plugins::plugins_search,
            commands::plugins::plugins_run,
            commands::memory::memory_instructions,
            commands::memory::memory_instructions_version,
            commands::memory::memory_write_instructions,
            commands::memory::memory_learned,
            commands::memory::memory_write_fact,
            commands::memory::memory_remove_fact,
            commands::memory::memory_agent,
            commands::agents::agent_activity_snapshot,
            commands::agents::agent_unheard_snapshot,
            commands::agents::agent_answered,
            commands::agents::subagent_snapshot,
            commands::agents::mcp_reply,
            commands::agents::set_subagent_terminals,
            commands::agents::set_codex_guard,
            commands::agents::claude_extensions,
            commands::agents::claude_launch_defaults,
            commands::agents::agent_models,
            commands::agents::gemini_extension_linked,
            commands::agents::claude_hooks_off_by,
            commands::agents::gemini_link_extension,
            commands::agents::subagent_extras,
            commands::agents::check_subagent_extras,
            commands::agents::codex_linear_login,
            commands::presets::agent_preset_missing,
            commands::fleet_types::fleet_scratch_folder,
            background::keep_running_state,
            background::keep_running_set,
            background::keep_running_close,
            background::keep_running_hide,
            background::keep_running_show,
            background::keep_running_quit,
            background::sign_in_set,
            widget::widget_snapshot,
            widget::widget_state,
            widget::widget_set_enabled,
            widget::widget_go,
            widget::widget_dismiss,
            widget::widget_fit,
            worktrees::commands::worktrees_names,
            worktrees::commands::worktrees_offers,
            worktrees::commands::worktrees_remove,
            worktrees::commands::worktrees_folder,
            worktrees::commands::worktrees_folder_set,
            worktrees::commands::worktrees_scratch,
            worktrees::commands::worktrees_scratch_remove,
            worktrees::commands::worktrees_sweep,
            worktrees::commands::worktrees_plans,
            worktrees::commands::worktrees_space,
            worktrees::commands::worktrees_bring_back,
            worktrees::commands::worktrees_cleanup_available,
            worktrees::commands::worktrees_cleanup_rules,
            worktrees::commands::worktrees_cleanup_change,
            worktrees::commands::worktrees_rebuildable,
            worktrees::commands::worktrees_branches,
            worktrees::commands::worktrees_project_file,
            worktrees::commands::worktrees_setup_commands,
            worktrees::commands::worktrees_approve_setup,
            worktrees::commands::worktrees_run_setup,
        ])
        .build(tauri::generate_context!())
        .expect("error while building the dummyPlane application");

    app.run(|handle, event| {
        // Agents must not outlive the window that shows them; their screens are
        // saved first so they can be shown again, stopped, on the next start.
        if let tauri::RunEvent::Exit = event {
            commands::pty::flush_scrollbacks(handle, true);
            handle.state::<PtyManager>().kill_all();
            chat_client::web_access::end(handle);
            handle.state::<agents::engine::EngineState>().stop();
        }
    });
}

const COULD_NOT_START: &str = "dummyPlane could not start";

/// The dialog of a database that does not open, in the app's voice (docs/design-system.md,
/// Alerts): what failed and what to do, then the file, the error's own text last.
fn database_failure(path: &std::path::Path, err: &dyn std::fmt::Display) -> (String, String) {
    let shown = path.display();
    (
        COULD_NOT_START.to_string(),
        format!(
            "dummyPlane could not open its database, so it will close.\n\nCheck that this file can be read and written, then start dummyPlane again:\n{shown}\n\nDetails: {err}"
        ),
    )
}

/// The first day of the projects that still have it to come, then what the user approved in each project, so that a start
/// finds it in memory. Off the window's thread: a start that comes before waits for its own project alone.
fn read_approvals(app: AppHandle) {
    std::thread::spawn(move || {
        let (approvals, db) = (
            app.state::<library::approvals::Approvals>(),
            app.state::<Db>(),
        );
        library::before::settle_all(&approvals, &db);
        match db.with(|conn| db::projects::list(conn)) {
            Ok(projects) => {
                for project in projects {
                    approvals.of(&db, &project.id);
                }
            }
            Err(error) => {
                log::error!("the projects could not be read for their approvals: {error}")
            }
        }
    });
}

fn spawn_scrollback_flusher(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(SCROLLBACK_FLUSH_INTERVAL);
            commands::pty::flush_scrollbacks(&app, false);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::database_failure;

    /// The database's dialog says what failed and what to do first, the raw error last.
    #[test]
    fn a_database_that_does_not_open_says_what_to_do_before_the_error() {
        let path = std::path::Path::new("C:/data/dummyplane.db");
        let (title, message) = database_failure(path, &"disk I/O error");
        assert_eq!(title, "dummyPlane could not start");
        assert!(message.starts_with("dummyPlane could not open its database"));
        let next = message.find("start dummyPlane again").unwrap();
        let file = message.find("C:/data/dummyplane.db").unwrap();
        let detail = message.find("Details: disk I/O error").unwrap();
        assert!(next < file && file < detail);
        assert!(message.ends_with("Details: disk I/O error"));
        assert!(!message.contains('!'));
    }

    /// `run` builds the window from the config by its label, not its position.
    #[test]
    fn the_config_declares_a_window_labelled_main() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = config["app"]["windows"].as_array().unwrap();
        assert!(windows.iter().any(|window| window["label"] == "main"));
    }
}

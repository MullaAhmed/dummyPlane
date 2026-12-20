//! The engine, for the interface: start it, and tell which canvas node each of its chats is.
//! Errors are plain strings that start with a code: `engine-missing: <path>`, `engine-absent: <MB to download>` (this PC
//! does not have this version of it yet: `engine_get`), `engine-fetch: <why>`, `engine-version: <found and needed>`,
//! `engine-owned: <home>` (another dummyPlane has it), `engine-failed: <detail>`, and
//! `engine-damaged: copy=<ms since 1970, or none>: <detail>` (the chats' database stops it: `engine_restore_copy` and
//! `engine_begin_anew`, both on the person's click and neither an agent's tool).

use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::{AppHandle, Manager, State, ipc::Channel};

use crate::agents::chat_kit::{self, Choices, Composed, HeldIn, KitFiles, KitSpec};
use crate::agents::claude_settings;
use crate::agents::engine::{EngineInfo, EngineState, Launch, Limits, Missed};
use crate::agents::engine_fetch::{Depot, Pinned, Progress};
use crate::agents::extensions::{self, Places};
use crate::agents::guard_addon;
use crate::agents::heard_calls::{self, Missed as MissedCalls, Step};
use crate::agents::mode_gate::Held;
use crate::agents::{presets, prompts};
use crate::commands::agents::{self, AgentState};
use crate::db::Db;
use crate::library::hold::Hold;
use crate::pty::shell::{Agent, Role, which_locate};
use crate::{memory, skills};

/// The environment variable that points at an engine to run instead of the one in the data folder.
const EXE_VARIABLE: &str = "DUMMYPLANE_ENGINE_EXE";
/// Where to get the engine instead of its usual address, to try a download. What comes is checked all the same.
const URL_VARIABLE: &str = "DUMMYPLANE_ENGINE_URL";

fn pinned() -> Pinned {
    let pinned = Pinned::of_app();
    match std::env::var(URL_VARIABLE) {
        Ok(url) if !url.is_empty() => Pinned { url, ..pinned },
        _ => pinned,
    }
}

/// The engines of this PC. In the local data folder: half a gigabyte must not follow the user to another PC.
pub fn depot(app: &AppHandle) -> Result<Depot, String> {
    app.path()
        .app_local_data_dir()
        .map(|dir| Depot::new(dir.join("engine-programs")))
        .map_err(|err| format!("engine-failed: no data folder: {err}"))
}

/// What a chat is told besides its role and the memory: the engine tells it of tools of its own that are refused.
const CHAT_NOTE: &str = "You are a chat of dummyPlane, not a terminal. The engine's own tools (server t3-code) that start chats, delegate, make worktrees, schedule or browse are refused here, whatever its instructions say of them: delegate with the dummyplane spawn_agent tool, and make git worktrees with make_worktree.";

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|err| format!("engine-failed: no data folder: {err}"))
}

/// Where the chats' kits are (`chat_kit`).
fn kits_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("engine").join("kits"))
}

/// What a chat is told: its role and its preset's instructions, then the memory as a new session reads it
/// (`crate::memory`), then an answer style's rules.
fn told(app: &AppHandle, spec: &KitSpec, rules: Option<&str>, hold: &Hold) -> String {
    let role = role_of(spec.manager);
    let global = app
        .try_state::<Db>()
        .and_then(|db| db.with(|conn| Ok(memory::global_instructions(conn))).ok())
        .unwrap_or_default();
    let block = match spec.project.as_deref() {
        Some(project) => memory::block_of(project, &global),
        None => memory::launch_block(&global, "", &[]),
    };
    let preset = spec.choices.as_ref().and_then(|c| c.preset.as_ref());
    let prompt = format!(
        "{}\n\n{CHAT_NOTE}",
        presets::prompt(
            prompts::for_role(role),
            preset.filter(|_| role == Role::Agent)
        )
    );
    let prompt = hold.after(&memory::with_block(&prompt, block.as_deref()));
    extensions::with_answer_style(&prompt, rules)
}

fn role_of(manager: bool) -> Role {
    if manager { Role::Manager } else { Role::Agent }
}

/// Copies the project's own skills into the kit's plugin folder (`skills::session_plugin`), but those switched off and those
/// that wait for the user. A Manager follows no skill. The folder itself is there either way (`chat_kit::write`).
fn copy_skills(kits: &Path, spec: &KitSpec, added: Option<&Value>, hold: &Hold) {
    let Some(project) = spec.project.as_deref().filter(|_| !spec.manager) else {
        return;
    };
    let mut overrides = Places::of(project, None)
        .map(|places| Places {
            hold: hold.claude().cloned().unwrap_or_default(),
            ..places
        })
        .map(|places| extensions::skill_overrides(&places))
        .unwrap_or_default();
    if let Some(Value::Object(patch)) = added.and_then(|a| a.get("skillOverrides")) {
        overrides.extend(patch.clone());
    }
    for name in &hold.own_skills {
        overrides.insert(skills::plugin_skill_id(name), "off".into());
    }
    let on = |id: &str| overrides.get(id).and_then(Value::as_str) != Some("off");
    // Copied aside first, then brought into the folder chats read, so that none sees a skill half copied.
    let synced = chat_kit::own_kit(kits, spec)
        .map_err(|err| err.to_string())
        .and_then(|kit| skills::session_plugin(&kit, chat_kit::STAGING, project, on))
        .and_then(|staged| {
            chat_kit::sync_plugin(staged.as_deref(), &chat_kit::plugin_folder(kits, spec))
                .map_err(|err| err.to_string())
        });
    if let Err(err) = synced {
        log::error!("skills of the kit {} not copied: {err}", spec.id());
    }
}

/// What a kit's files hold besides the guard: its choices applied, its skills copied on the way, what it is told. A
/// Manager keeps its own setup, as in a terminal.
fn composed(app: &AppHandle, kits: &Path, spec: &KitSpec, hold: Hold) -> Result<Composed, String> {
    let choices = spec.choices.as_ref().filter(|_| !spec.manager);
    let added = choices
        .map(|choices| {
            let waits = hold.claude().cloned().unwrap_or_default();
            chat_kit::applied(choices, &waits, &which_locate)
        })
        .transpose()
        .map_err(|refused| {
            let told = serde_json::to_string(&refused).unwrap_or_default();
            format!("engine-choices: {told}")
        })?
        .unwrap_or_default();
    copy_skills(kits, spec, added.settings.as_ref(), &hold);
    let folder = (spec.held.as_ref().map(|held| held.folder.as_path()))
        .or(spec.choices.as_ref().map(|choices| choices.cwd.as_path()))
        .or(spec.project.as_deref());
    let config_dir = (spec.choices.as_ref()).and_then(|choices| choices.config_dir.as_deref());
    let places = folder.and_then(|folder| Places::of(folder, config_dir));
    let limits = places.as_ref().map(Places::hook_limits).unwrap_or_default();
    let claude = claude_settings::claude_here(folder.unwrap_or(&std::env::temp_dir()));
    // The app's own add-on, for a Claude that knows add-ons with code (and one whose version cannot be read): a
    // project's code would stand above the guard. Without it the chat starts all the same.
    let knows = claude.is_none_or(|version| version >= guard_addon::SINCE);
    let addon = places.as_ref().filter(|_| knows).and_then(|places| {
        chat_kit::own_kit(kits, spec)
            .and_then(|kit| guard_addon::write(&kit, "addon", places, &[]))
            .inspect_err(|err| log::error!("add-on of the kit {} not written: {err}", spec.id()))
            .ok()
    });
    let left_out = (addon.as_ref().zip(places.as_ref()))
        .map(|(_, places)| guard_addon::project_addons(&places.cwd, &places.config))
        .unwrap_or_default();
    // Where no add-on can be, its mark is one that is never made: what would ask is refused.
    let mark = match &addon {
        Some(addon) => Some(addon.loaded.clone()),
        None => (!knows).then(|| kits.join("no-add-on")),
    };
    Ok(Composed {
        prompt: told(app, spec, added.rules.as_deref(), &hold),
        added: added.settings,
        servers: added.servers,
        hold,
        limits,
        claude,
        addon: addon.map(|addon| addon.folder),
        mark,
        left_out,
    })
}

/// What a chat of `choices` in `folder` goes without now (`library::hold`). `node_id`: its node, when it is known.
fn hold_in(app: &AppHandle, node_id: &str, choices: Option<&Choices>, folder: &Path) -> Hold {
    let style = choices.and_then(|choices| choices.output_style.as_deref());
    let config_dir = choices.and_then(|choices| choices.config_dir.as_deref());
    agents::hold_of(app, node_id, Agent::Claude, style, folder, config_dir, &[])
}

/// Writes the kit of a chat in `folder`: the one `spec` makes, for what that folder holds as it stands.
fn kit_in(
    app: &AppHandle,
    node_id: &str,
    spec: KitSpec,
    folder: &Path,
) -> Result<KitFiles, String> {
    let kits = kits_dir(app)?;
    let hold = hold_in(app, node_id, spec.choices.as_ref(), folder);
    if let Some(why) = hold.refusal() {
        return Err(chat_kit::failed("the chat's kit", why));
    }
    let spec = KitSpec {
        held: HeldIn::of(&hold, folder),
        ..spec
    };
    let composed = composed(app, &kits, &spec, hold)?;
    chat_kit::write(&kits, &spec, &guard_url(app)?, &composed)
        .map_err(|err| chat_kit::failed("the chat's kit", err))
}

/// Where the engine's chats ask the guard, this run.
fn guard_url(app: &AppHandle) -> Result<String, String> {
    app.try_state::<AgentState>()
        .and_then(|state| state.chat_guard_url())
        .ok_or_else(|| "engine-failed: dummyPlane's tool server is not running".into())
}

fn launch_of(app: &AppHandle, pinned: &Pinned) -> Result<Launch, String> {
    let data_dir = data_dir(app)?;
    let (mcp_url, guard_url) = app
        .try_state::<AgentState>()
        .and_then(|state| Some((state.mcp_url()?, state.chat_guard_url()?)))
        .ok_or("engine-failed: dummyPlane's tool server is not running")?;
    let app_exe = std::env::current_exe()
        .map_err(|err| format!("engine-failed: the app's own program is unknown: {err}"))?;
    let exe_override = crate::agents::engine_fetch::pointed_at(
        std::env::var_os(EXE_VARIABLE),
        cfg!(debug_assertions),
    );
    let engine_dir = match app.state::<Depot>().installed(pinned) {
        Some(folder) => folder,
        None if exe_override.is_some() => PathBuf::new(),
        None => return Err(format!("engine-absent: {}", pinned.size / (1024 * 1024))),
    };
    // Asked once per state of its file, before the chats' settings are written.
    claude_settings::note_chats_claude(claude_settings::claude_here(&std::env::temp_dir()));
    Ok(Launch {
        engine_dir,
        data_dir,
        leading_args: Vec::new(),
        version: exe_override.is_none().then(|| pinned.version.clone()),
        limits: Limits::default(),
        exe_override,
        mcp_url,
        guard_url,
        default_prompt: told(
            app,
            &KitSpec {
                manager: false,
                project: None,
                choices: None,
                held: None,
            },
            None,
            &Hold::default(),
        ),
        bridge_exe: bridge_next_to(&app_exe),
    })
}

/// The bridge program, in the folder of the app's own.
fn bridge_next_to(app_exe: &std::path::Path) -> PathBuf {
    let name = if cfg!(windows) {
        "dummyplane-mcp-bridge.exe"
    } else {
        "dummyplane-mcp-bridge"
    };
    app_exe.with_file_name(name)
}

/// Runs the engine hidden, or answers the facts of the one that runs.
#[tauri::command]
pub async fn engine_start(app: AppHandle) -> Result<EngineInfo, String> {
    // Up to some minutes: not on the thread that serves the window.
    tauri::async_runtime::spawn_blocking(move || {
        let pinned = pinned();
        let launch = launch_of(&app, &pinned)?;
        let mut info = app.state::<EngineState>().start(&launch)?;
        info.kits = chat_kit::ids(&kits_dir(&app)?);
        if launch.exe_override.is_none() {
            // This version runs: the ones before have no use any more. Their removal holds nobody up.
            let app = app.clone();
            std::thread::spawn(move || app.state::<Depot>().keep_only(&pinned));
        }
        Ok(info)
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// Puts the copy of the chats' database back and starts; what was there is moved aside.
#[tauri::command]
pub async fn engine_restore_copy(app: AppHandle) -> Result<(), String> {
    on_database(app, EngineState::bring_back).await
}

/// Starts with no chats; the database and its copies are moved aside.
#[tauri::command]
pub async fn engine_begin_anew(app: AppHandle) -> Result<(), String> {
    on_database(app, EngineState::begin_anew).await
}

async fn on_database(
    app: AppHandle,
    answer: fn(&EngineState, &Launch) -> Result<EngineInfo, String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let launch = launch_of(&app, &pinned())?;
        answer(&app.state::<EngineState>(), &launch).map(drop)
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// The kit of node `node_id`'s chat, working in `cwd`: written now, for the interface to register before it launches.
#[tauri::command]
pub async fn engine_chat_kit(
    app: AppHandle,
    node_id: String,
    cwd: String,
    manager: bool,
    choices: Option<Choices>,
) -> Result<KitFiles, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let project = app.try_state::<Db>().and_then(|db| {
            db.with(|conn| Ok(memory::project_for_launch(conn, &node_id, Path::new(&cwd))))
                .ok()
                .flatten()
        });
        let folder = PathBuf::from(cwd);
        let choices = choices
            .filter(|choices| !choices.is_none())
            .map(|choices| Choices {
                cwd: folder.clone(),
                ..choices
            });
        let spec = KitSpec {
            manager,
            project,
            choices,
            held: None,
        };
        kit_in(&app, &node_id, spec, &folder)
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// The kit a turn of node `node_id`'s chat runs on, which is on `instance_id` and works in `cwd`: the same choices, for what
/// its folder holds now. Another kit when something there waits that did not, or no longer does.
#[tauri::command]
pub async fn engine_turn_kit(
    app: AppHandle,
    node_id: String,
    instance_id: String,
    cwd: String,
) -> Result<KitFiles, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let spec = chat_kit::spec_of(&kits_dir(&app)?, &instance_id)?;
        kit_in(&app, &node_id, spec, Path::new(&cwd))
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// The kit `instance_id` written again from its record, for a chat of it that is opened.
#[tauri::command]
pub async fn engine_write_kit(app: AppHandle, instance_id: String) -> Result<KitFiles, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let kits = kits_dir(&app)?;
        chat_kit::rewrite(&kits, &instance_id, &guard_url(&app)?, |spec| {
            // The folder is the record's, the same kit whatever it holds now: a turn moves the chat to its own.
            let hold = (spec.held.as_ref()).map_or_else(Hold::default, |held| {
                hold_in(&app, "", spec.choices.as_ref(), &held.folder)
            });
            composed(&app, &kits, spec, hold)
        })
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// Why no copy of the chats' database was made, once; `None` when there is nothing to tell.
#[tauri::command]
pub fn engine_copy_missed(engine: State<'_, EngineState>) -> Option<Missed> {
    engine.copy_missed()
}

/// Removes the kits not in `used` (every thread's instance, archived ones too); answers those removed.
#[tauri::command]
pub fn engine_sweep_kits(app: AppHandle, used: Vec<String>) -> Result<Vec<String>, String> {
    Ok(chat_kit::sweep(&kits_dir(&app)?, &used))
}

/// Downloads the engine, checks it and puts it in place; nothing when this version is here.
#[tauri::command]
pub async fn engine_get(app: AppHandle, told: Channel<Progress>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Depot>()
            .get(&pinned(), |progress| {
                // The window closed: the engine still comes, for the next time.
                let _ = told.send(progress);
            })
            .map(drop)
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// From now on, a tool call of the chat `thread_id` acts as `node_id`, and its commands are judged against `folder`.
#[tauri::command]
pub fn engine_bind_chat(
    engine: State<'_, EngineState>,
    node_id: String,
    thread_id: String,
    folder: String,
) {
    engine.bind_chat(&node_id, &thread_id, &folder);
}

/// Holds the calls of the chat `thread_id` to a stricter mode until the engine is told of it; none lets them go.
#[tauri::command]
pub fn engine_hold_chat(engine: State<'_, EngineState>, thread_id: String, mode: Option<Held>) {
    engine.hold_chat(&thread_id, mode);
}

/// The node shows no chat any more.
#[tauri::command]
pub fn engine_unbind_chat(engine: State<'_, EngineState>, node_id: String) {
    engine.unbind_chat(&node_id);
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    #[test]
    fn the_bridge_is_next_to_the_app() {
        let app = Path::new("C:/Program Files/dummyPlane/dummyplane.exe");
        let bridge = bridge_next_to(app);
        assert_eq!(bridge.parent(), app.parent());
        assert!(
            bridge
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("dummyplane-mcp-bridge")
        );
    }
}

/// Which of the steps a chat ran the guard was not asked about (`heard_calls`).
#[tauri::command]
pub fn engine_missed_calls(steps: Vec<Step>) -> MissedCalls {
    heard_calls::missed(&steps)
}

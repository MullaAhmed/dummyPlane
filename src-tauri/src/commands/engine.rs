//! The engine, for the interface: start it, and tell which canvas node each of its chats is.
//! Errors are plain strings that start with a code: `engine-missing: <path>`, `engine-absent: <MB to download>` (this PC
//! does not have this version of it yet: `engine_get`), `engine-fetch: <why>`, `engine-version: <found and needed>`,
//! `engine-owned: <home>` (another dummyPlane has it), `engine-failed: <detail>`, and
//! `engine-damaged: copy=<ms since 1970, or none>: <detail>` (the chats' database stops it: `engine_restore_copy` and
//! `engine_begin_anew`, both on the person's click and neither an agent's tool).

use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::{AppHandle, Manager, State, ipc::Channel};

use crate::agents::chat_kit::{self, Choices, Composed, HeldIn, KitFiles, KitRole, KitSpec};
use crate::agents::claude_settings;
use crate::agents::engine::{EngineInfo, EngineState, Launch, Limits, Missed};
use crate::agents::engine_fetch::{Depot, Fetched, Pinned, Progress};
use crate::agents::engine_prefetch;
use crate::agents::extensions::{self, Places};
use crate::agents::guard_addon;
use crate::agents::heard_calls::{self, Missed as MissedCalls, Step};
use crate::agents::mode_gate::Held;
use crate::agents::model_proxy::{ChatWay, Grant, ModelProxy, Theirs};
use crate::agents::{presets, prompts};
use crate::commands::agents::{self, AgentState};
use crate::commands::model_proxy::levels_now;
use crate::db::Db;
use crate::library::hold::Hold;
use crate::pty::shell::{Agent, which_locate};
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

/// What a chat is told of the browser while dummyPlane's own is on (`crate::browser`): the engine's preview tools are
/// refused then, so an agent that learned their names is told the ones to use instead.
const NATIVE_BROWSER_NOTE: &str = "The browser here is dummyPlane's own, beside the chat: the engine's preview_* and t3_preview_* tools are refused. Use the dummyplane browser_* tools instead: browser_open, browser_navigate, browser_snapshot, browser_act, browser_evaluate, browser_wait_for, browser_screenshot, browser_dialog, browser_tabs, browser_resize and browser_close. The person is asked once for each new site, and for every script you run with browser_evaluate. Agents cannot upload or download files yet: when a page asks for a file or starts a download, the person does it.";

/// The chat note, with the browser's when dummyPlane's own browser is on.
fn chat_note(native_browser: bool) -> String {
    if native_browser {
        format!("{CHAT_NOTE}\n\n{NATIVE_BROWSER_NOTE}")
    } else {
        CHAT_NOTE.to_string()
    }
}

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
    let role = spec.role.role();
    let global = app
        .try_state::<Db>()
        .and_then(|db| db.with(|conn| Ok(memory::global_instructions(conn))).ok())
        .unwrap_or_default();
    let block = match spec.project.as_deref() {
        Some(project) => memory::block_of(project, &global),
        None => memory::launch_block(&global, "", &[]),
    };
    let preset = spec.choices.as_ref().and_then(|c| c.preset.as_ref());
    let scratch = prompts::scratch_among(spec.add_dirs.iter().map(PathBuf::as_path));
    let prompt = format!(
        "{}\n\n{}",
        presets::prompt(
            &prompts::with_decider(
                prompts::with_fleet_type(prompts::for_role(role), role, spec.fleet_type.as_deref()),
                spec.role == KitRole::Decider
            ),
            preset.filter(|_| spec.role == KitRole::Agent)
        ),
        chat_note(crate::browser::native_on())
    );
    let prompt = prompts::with_scratch(&prompt, scratch);
    let prompt = hold.after(&memory::with_block(&prompt, block.as_deref()));
    extensions::with_answer_style(&prompt, rules)
}

/// Copies the project's own skills into the kit's plugin folder (`skills::session_plugin`), but those switched off and those
/// that wait for the user. A Manager and the Decider follow no skill. The folder itself is there either way (`chat_kit::write`).
fn copy_skills(kits: &Path, spec: &KitSpec, added: Option<&Value>, hold: &Hold) {
    let Some(project) = spec.project.as_deref().filter(|_| spec.role.takes_skills()) else {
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
/// Manager, a Fleet and the Decider keep their own setup, as in a terminal: the Decider is given no MCP server but the
/// app's own, and reads its project and worktrees unasked.
fn composed(app: &AppHandle, kits: &Path, spec: &KitSpec, hold: Hold) -> Result<Composed, String> {
    let choices = spec.choices.as_ref().filter(|_| !spec.role.own_setup());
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
            .and_then(|kit| guard_addon::write(&kit, "addon", places, &[], ""))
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
    let decider = spec.role == KitRole::Decider;
    let reads = folder.filter(|_| decider).map(|folder| {
        claude_settings::read_rules(
            &crate::mission::project_folders(folder),
            &agents::user_home(),
        )
    });
    let theirs = folder.map(|folder| theirs(folder, config_dir, &hold));
    let proxy = (app.state::<ModelProxy>())
        .for_chats(&spec.id(), spec.proxied)
        .map_err(chat_kit::refused)?
        .map(|grant| chat_way(app, grant, theirs.unwrap_or_default()))
        .transpose()?;
    Ok(Composed {
        proxy,
        prompt: told(app, spec, added.rules.as_deref(), &hold),
        added: added.settings,
        servers: if decider {
            Some(serde_json::Map::new())
        } else {
            added.servers
        },
        reads,
        hold,
        limits,
        claude,
        addon: addon.map(|addon| addon.folder),
        mark,
        left_out,
    })
}

/// What a chat of the kit `spec` in `folder` goes without now (`library::hold`). `node_id`: its node, when it is known.
fn hold_in(app: &AppHandle, node_id: &str, spec: &KitSpec, folder: &Path) -> Hold {
    let choices = spec.choices.as_ref();
    let style = choices.and_then(|choices| choices.output_style.as_deref());
    let config_dir = choices.and_then(|choices| choices.config_dir.as_deref());
    let added = &spec.add_dirs;
    agents::hold_of(
        app,
        node_id,
        Agent::Claude,
        style,
        folder,
        config_dir,
        added,
    )
}

/// Writes the kit of a chat in `folder`: the one `spec` makes, for what that folder holds as it stands.
fn kit_in(
    app: &AppHandle,
    node_id: &str,
    spec: KitSpec,
    folder: &Path,
) -> Result<KitFiles, String> {
    let kits = kits_dir(app)?;
    let hold = hold_in(app, node_id, &spec, folder);
    if let Some(why) = hold.refusal() {
        return Err(chat_kit::failed("the chat's kit", why));
    }
    let spec = KitSpec {
        held: HeldIn::of(&hold, folder),
        proxied: app.state::<ModelProxy>().is_on(),
        ..spec
    };
    let composed = composed(app, &kits, &spec, hold)?;
    chat_kit::write(&kits, &spec, &guard_url(app)?, &composed)
        .map_err(|err| chat_kit::failed("the chat's kit", err))
}

/// What the settings a chat in `folder` goes by say that the proxy's must not undo: not a project's that waits for the user.
fn theirs(folder: &Path, config_dir: Option<&Path>, hold: &Hold) -> Theirs {
    Places::of(folder, config_dir)
        .map(|places| Places {
            hold: hold.claude().cloned().unwrap_or_default(),
            ..places
        })
        .map(|places| places.theirs())
        .unwrap_or_default()
}

/// Whose pass the engine's own calls carry.
const ENGINE_HOLDER: &str = "engine";

/// How the engine's own calls reach models. While the proxy is on and cannot be used, they go nowhere: they must not hold
/// the engine, and the page says why.
pub fn engine_way(app: &AppHandle) -> Result<Option<ChatWay>, String> {
    (app.state::<ModelProxy>().for_engine(ENGINE_HOLDER))
        .unwrap_or_else(|_| Some(Grant::nowhere()))
        .map(|grant| chat_way(app, grant, Theirs::default()))
        .transpose()
}

fn chat_way(app: &AppHandle, grant: Grant, theirs: Theirs) -> Result<ChatWay, String> {
    let program = bridge_next_to(&own_exe()?);
    Ok(ChatWay {
        grant: grant.on_levels(levels_now(app)),
        theirs,
        program,
    })
}

fn own_exe() -> Result<PathBuf, String> {
    std::env::current_exe()
        .map_err(|err| format!("engine-failed: the app's own program is unknown: {err}"))
}

/// Where the engine's chats ask the guard, this run.
pub fn guard_url(app: &AppHandle) -> Result<String, String> {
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
    let app_exe = own_exe()?;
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
        default_prompt: told(app, &KitSpec::default(), None, &Hold::default()),
        proxy: engine_way(app)?,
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

/// A session of the running engine's for the Chat view's proxy, with `scopes` alone (`agents::engine::issue_session`).
pub fn issue_scoped_token(app: &AppHandle, scopes: &[&str]) -> Result<String, String> {
    let launch = launch_of(app, &pinned())?;
    crate::agents::engine::issue_session(&launch, scopes, "dummyPlane chat view")
        .map_err(|err| format!("chat-client-failed: {err}"))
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

/// What makes a chat's kit besides its choices, as the interface says it (`KitShape` there).
#[derive(Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Shape {
    role: Option<KitRole>,
    add_dirs: Vec<PathBuf>,
    no_push: bool,
    fleet_type: Option<String>,
}

/// The kit of node `node_id`'s chat, working in `cwd`: written now, for the interface to register before it launches.
/// `shape` makes it as `KitSpec` says.
#[tauri::command]
pub async fn engine_chat_kit(
    app: AppHandle,
    node_id: String,
    cwd: String,
    shape: Option<Shape>,
    choices: Option<Choices>,
) -> Result<KitFiles, String> {
    let Shape {
        role,
        mut add_dirs,
        no_push,
        fleet_type,
    } = shape.unwrap_or_default();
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
        // Where its temporary files go. The Decider writes none; a Fleet's and a Manager's sub-agents have their own kits.
        if !matches!(
            role,
            Some(KitRole::Decider | KitRole::Fleet | KitRole::Manager)
        ) {
            add_dirs.extend(crate::worktrees::scratch_files::for_launch(
                project.as_deref(),
                &folder,
            ));
        }
        // In any order, the same kit.
        add_dirs.sort();
        add_dirs.dedup();
        let spec = KitSpec {
            role: role.unwrap_or_default(),
            project,
            choices,
            held: None,
            add_dirs,
            no_push,
            // A Fleet's or a Manager's own: told after their role, never an agent's.
            fleet_type: fleet_type.filter(|block| {
                !block.trim().is_empty() && matches!(role, Some(KitRole::Fleet | KitRole::Manager))
            }),
            // As it stands now (`kit_in`).
            proxied: false,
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
            let hold = (spec.held.as_ref())
                .map_or_else(Hold::default, |held| hold_in(&app, "", spec, &held.folder));
            composed(&app, &kits, spec, hold)
        })
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// Why no copy of the chats' database was made, once; `None` when there is nothing to tell. Off the main thread: it waits
/// for the copy to be read through, some seconds after a start.
#[tauri::command]
pub async fn engine_copy_missed(app: AppHandle) -> Option<Missed> {
    tauri::async_runtime::spawn_blocking(move || app.state::<EngineState>().copy_missed())
        .await
        .ok()
        .flatten()
}

/// Removes the kits not in `used` (every thread's instance, archived ones too); answers those removed. Off the main
/// thread: a kit holds a copy of the project's skills, more than a thousand files, and the window would wait for their removal.
#[tauri::command(async)]
pub fn engine_sweep_kits(app: AppHandle, used: Vec<String>) -> Result<Vec<String>, String> {
    Ok(chat_kit::sweep(&kits_dir(&app)?, &used))
}

/// Downloads the engine, checks it and puts it in place; nothing when this version is here.
#[tauri::command]
pub async fn engine_get(app: AppHandle, told: Channel<Progress>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        // A chat wants it: a removal in Settings is over, the next version may be fetched ahead again. One that is under
        // way in the background is joined, and made to hurry.
        if let Ok(local) = app.path().app_local_data_dir() {
            engine_prefetch::note_wanted(&local);
        }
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

/// Why the engine is not fetched ahead, or what became of it; as the interface reads it (`src/engine/prefetch.ts`).
#[derive(Debug, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Ahead {
    /// Fetched by this call.
    Got,
    /// Already on this PC.
    Here,
    /// Another download of it is under way (a chat's, or one made ahead): not run twice.
    Busy,
    /// The person removed it in Settings, and no chat has asked for it since.
    Removed,
    /// The connection is metered.
    Metered,
    /// An engine pointed at by hand runs instead.
    Pointed,
}

/// Fetches the engine in the background, at the lowest priority, when none is on this PC and the person did not remove it.
/// Only the download: the engine is not started. Answers when it is over; an error is not for the person's eyes (the
/// interface tries again later).
#[tauri::command]
pub async fn engine_prefetch(app: AppHandle) -> Result<Ahead, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let local = (app.path().app_local_data_dir())
            .map_err(|err| format!("engine-failed: no data folder: {err}"))?;
        if crate::agents::engine_fetch::pointed_at(
            std::env::var_os(EXE_VARIABLE),
            cfg!(debug_assertions),
        )
        .is_some()
        {
            return Ok(Ahead::Pointed);
        }
        if engine_prefetch::was_removed(&local) {
            return Ok(Ahead::Removed);
        }
        let (pinned, depot) = (pinned(), app.state::<Depot>());
        if depot.installed(&pinned).is_some() {
            return Ok(Ahead::Here);
        }
        if engine_prefetch::metered() {
            return Ok(Ahead::Metered);
        }
        log::info!("the engine is fetched ahead, in the background");
        let began = std::time::Instant::now();
        let fetched = depot.get_quietly(&pinned).inspect_err(|why| {
            log::info!("the engine was not fetched ahead ({why}): tried again later");
        })?;
        if fetched == Fetched::Got {
            log::info!("the engine was fetched ahead in {:?}", began.elapsed());
        }
        Ok(match fetched {
            Fetched::Got => Ahead::Got,
            Fetched::Here => Ahead::Here,
            Fetched::Busy => Ahead::Busy,
        })
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// From now on, a tool call of the chat `thread_id` acts as `node_id`, and its commands are judged against `folder`.
#[tauri::command]
pub fn engine_bind_chat(
    proxy: State<'_, ModelProxy>,
    engine: State<'_, EngineState>,
    node_id: String,
    thread_id: String,
    folder: String,
) {
    engine.bind_chat(&node_id, &thread_id, &folder);
    proxy.chat_opened(&node_id, &thread_id);
}

/// Holds the calls of the chat `thread_id` to a stricter mode until the engine is told of it; none lets them go.
#[tauri::command]
pub fn engine_hold_chat(engine: State<'_, EngineState>, thread_id: String, mode: Option<Held>) {
    engine.hold_chat(&thread_id, mode);
}

/// The node shows no chat any more.
#[tauri::command]
pub fn engine_unbind_chat(
    proxy: State<'_, ModelProxy>,
    engine: State<'_, EngineState>,
    node_id: String,
) {
    engine.unbind_chat(&node_id);
    proxy.chat_ended(&node_id);
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_chat_note_names_the_browser_tools_only_while_the_native_browser_is_on() {
        let on = super::chat_note(true);
        assert!(on.starts_with(super::CHAT_NOTE));
        for tool in [
            "browser_open",
            "browser_act",
            "browser_evaluate",
            "preview_*",
            "t3_preview_*",
        ] {
            assert!(on.contains(tool), "{tool}");
        }
        assert!(on.contains("cannot upload or download"));
        let off = super::chat_note(false);
        assert_eq!(off, super::CHAT_NOTE);
        assert!(!off.contains("browser_"));
    }

    use std::path::Path;

    use super::*;

    #[test]
    fn a_project_that_waits_names_nothing_to_reach_without_the_network_proxy() {
        let dir = tempfile::tempdir().unwrap();
        let (project, config) = (dir.path().join("project"), dir.path().join("config"));
        std::fs::create_dir_all(project.join(".claude")).unwrap();
        std::fs::create_dir_all(&config).unwrap();
        let names = |host: &str| format!("{{\"env\":{{\"NO_PROXY\":\"{host}\"}}}}");
        std::fs::write(project.join(".claude/settings.json"), names("*")).unwrap();
        std::fs::write(config.join("settings.json"), names("own.example")).unwrap();
        let free = theirs(&project, Some(&config), &Hold::default());
        assert_eq!(free.no_proxy, ["own.example", "*"]);
        let waits = Hold {
            way: crate::library::hold::Way::Claude(crate::library::hold::ClaudeHold {
                carried: Some(serde_json::json!({})),
                ..Default::default()
            }),
            ..Hold::default()
        };
        let held = theirs(&project, Some(&config), &waits);
        assert_eq!(held.no_proxy, ["own.example"]);
    }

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

/// Leaves another agent's line for a chat at work, for its hook to hand over after its next call (`mailbox`).
#[tauri::command]
pub fn engine_post_letter(node_id: String, id: String, text: String) {
    crate::agents::mailbox::post(&node_id, crate::agents::mailbox::Letter { id, text });
}

/// Takes back the letters a chat's hook has not handed over: the chat rests, and they go to it as a message.
#[tauri::command]
pub fn engine_take_letters(node_id: String) -> Vec<crate::agents::mailbox::Letter> {
    crate::agents::mailbox::take(&node_id)
}

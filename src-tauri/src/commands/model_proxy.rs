//! The model proxy, for its place in Settings (`agents::model_proxy`). The key comes in and never goes out: the page is told
//! that one is set. These commands are the window's: no agent's tool and no paired browser has them.

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::agents::extensions::Places;
use crate::agents::model_proxy::{self, LEVELS_KEY, Levels, ModelProxy, Speaks, Tried};
use crate::agents::{codex_profile, engine};
use crate::commands::engine::{engine_way, guard_url};
use crate::db::{Db, settings};
use crate::pty::shell::Agent;

/// The tools a person starts as agents of dummyPlane, in the catalog's order. Ollama runs its own models here.
const TOOLS: [Agent; 8] = [
    Agent::Claude,
    Agent::Codex,
    Agent::Gemini,
    Agent::Qwen,
    Agent::Cursor,
    Agent::Grok,
    Agent::Opencode,
    Agent::Aider,
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Told {
    #[serde(flatten)]
    state: model_proxy::State,
    /// The tools it does not serve, and why.
    not_served: Vec<NotServed>,
}

#[derive(Serialize)]
pub struct NotServed {
    agent: Agent,
    why: &'static str,
}

fn told(proxy: &ModelProxy) -> Told {
    let state = proxy.state();
    let not_served = TOOLS
        .into_iter()
        .filter_map(|agent| {
            let why = model_proxy::served(agent, state.speaks).err()?;
            Some(NotServed { agent, why })
        })
        .collect();
    Told { state, not_served }
}

/// Has the engine's own calls follow what was changed, from its next one on. Chats follow at their next turn.
fn follow(app: &AppHandle) {
    let done = app
        .path()
        .app_data_dir()
        .map_err(|err| err.to_string())
        .and_then(|data| {
            engine::follow_proxy(&data, &guard_url(app)?, engine_way(app)?.as_ref())
                .map_err(|err| err.to_string())
        });
    if let Err(err) = done {
        log::error!("the engine's own calls do not follow the model proxy: {err}");
    }
}

/// What the person's levels name, as Settings kept them last.
pub fn levels_now(app: &AppHandle) -> Levels {
    let stored = app
        .try_state::<Db>()
        .and_then(|db| db.with(|conn| settings::get(conn, LEVELS_KEY)).ok())
        .flatten();
    Levels::read(stored.as_ref())
}

/// The levels were changed: the engine's own calls take the light one's model.
#[tauri::command]
pub async fn model_proxy_levels(app: AppHandle) {
    if app.state::<ModelProxy>().is_on() {
        follow(&app);
    }
}

#[tauri::command]
pub fn model_proxy_state(proxy: State<'_, ModelProxy>) -> Told {
    told(&proxy)
}

#[tauri::command]
pub async fn model_proxy_save(
    app: AppHandle,
    url: String,
    key: Option<String>,
    speaks: Speaks,
) -> Result<Told, String> {
    let proxy = app.state::<ModelProxy>();
    proxy.save(&url, key.as_deref(), speaks)?;
    follow(&app);
    Ok(told(&proxy))
}

#[tauri::command]
pub async fn model_proxy_turn(app: AppHandle, on: bool) -> Result<Told, String> {
    let proxy = app.state::<ModelProxy>();
    proxy.turn(on)?;
    follow(&app);
    Ok(told(&proxy))
}

#[tauri::command]
pub async fn model_proxy_forget(app: AppHandle) -> Result<Told, String> {
    let proxy = app.state::<ModelProxy>();
    let gone = proxy.forget();
    // Off, even where Windows did not forget the key.
    follow(&app);
    gone?;
    Ok(told(&proxy))
}

#[tauri::command]
pub async fn model_proxy_test(app: AppHandle) -> Result<Vec<Tried>, String> {
    app.state::<ModelProxy>().test().await
}

/// Whether a tool is signed in, where that can be told without starting it: from its sign-in being there, never from what
/// it holds. A tool not named here is one it cannot be told of.
#[derive(Serialize)]
pub struct SignedIn {
    agent: Agent,
    signed_in: bool,
}

#[tauri::command]
pub async fn tools_signed_in() -> Vec<SignedIn> {
    let there = |path: Option<PathBuf>| path.is_some_and(|path| path.is_file());
    let claude = Places::of(&std::env::temp_dir(), None).is_some_and(|places| {
        // The account its own file names.
        crate::agents::claude_account::AccountCache::default()
            .account(&places.claude_json)
            .is_some()
    });
    let codex = there(codex_profile::codex_home().map(|home| home.join("auth.json")));
    let opencode = there(opencode_data().map(|data| data.join("auth.json")));
    vec![
        SignedIn {
            agent: Agent::Claude,
            signed_in: claude,
        },
        SignedIn {
            agent: Agent::Codex,
            signed_in: codex,
        },
        SignedIn {
            agent: Agent::Opencode,
            signed_in: opencode,
        },
    ]
}

/// opencode keeps its sign-ins there on every system, Windows included.
fn opencode_data() -> Option<PathBuf> {
    let data = std::env::var_os("XDG_DATA_HOME")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            crate::commands::agents::user_home()
                .join(".local")
                .join("share")
        });
    Some(data.join("opencode"))
}

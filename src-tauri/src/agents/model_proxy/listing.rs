//! The models the person's proxy lists (`GET /v1/models`), so that what dummyPlane offers is what the proxy has.
//!
//! Asked OpenAI's way first, whatever the proxy speaks: CLIProxyAPI (8.1.39) answers a call that names Anthropic's version,
//! or comes from Claude Code, with made-up names (`claude-fable-5-dd-los-1.6-tpg` for `gpt-6.1-sol`).

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::Value;
use std::collections::HashMap;

use super::{ModelProxy, OPENCODE_MODELS, Setup, Speaks, forward};
use crate::pty::shell::{Agent, checked_model};
use crate::sync::lock;

/// How long a list is offered before the proxy is asked again.
const WARM: Duration = Duration::from_secs(600);
const PATIENCE: Duration = Duration::from_secs(15);
/// A list is a few kilobytes: past this it is something else.
const BODY_LIMIT: usize = 4 * 1024 * 1024;
/// More than anyone chooses from.
const MOST: usize = 500;

/// A list read, and the setup it is of: another address, key or way of talking has its own.
pub(super) struct Kept {
    of: Arc<Setup>,
    at: Instant,
    names: Arc<Vec<String>>,
    levels: Arc<Levelled>,
}

/// The effort levels the proxy honours, by model.
type Levelled = HashMap<String, Vec<String>>;

/// What a proxy takes for a model it says nothing of (CLIProxyAPI's own, for a model given none).
const UNSAID: [&str; 3] = ["low", "medium", "high"];

/// A list that says the levels carries each model's whole instructions too.
const TOLD_LIMIT: usize = 16 * 1024 * 1024;

/// Whether a name is one of Claude's, by itself or its alias (`src/mission/router.ts`, CLAUDE_MODEL_NAME).
fn is_claude(model: &str) -> bool {
    let model = model.to_ascii_lowercase();
    ["claude", "haiku", "sonnet", "opus", "fable"]
        .iter()
        .any(|name| model.starts_with(name))
}

impl ModelProxy {
    /// What `agent` can be started on through the proxy; none while it is off or does not serve that tool. Codex is never
    /// given a Claude model.
    pub async fn models_for(&self, agent: Agent) -> Result<Option<Vec<String>>, String> {
        let setup = {
            let held = lock(&self.held);
            held.setup
                .clone()
                .filter(|setup| held.on && super::served(agent, setup.speaks).is_ok())
        };
        let Some(setup) = setup else {
            return Ok(None);
        };
        let fresh = (lock(&self.kept).as_ref()).is_some_and(|kept| kept.at.elapsed() < WARM);
        let names = match self.listed(&setup).filter(|_| fresh) {
            Some(names) => names,
            None => {
                let names = Arc::new(fetched(&setup).await?);
                let levels = Arc::new(told(&setup).await);
                *lock(&self.kept) = Some(Kept {
                    of: setup,
                    at: Instant::now(),
                    names: names.clone(),
                    levels,
                });
                names
            }
        };
        let fits = |name: &&String| agent != Agent::Codex || !is_claude(name);
        Ok(Some(names.iter().filter(fits).cloned().collect()))
    }

    /// The levels of each of `names` that is another maker's than Claude, as the list last read tells them.
    pub fn levels_of(&self, names: &[String]) -> Vec<(String, Vec<String>)> {
        let told = lock(&self.kept).as_ref().map(|kept| kept.levels.clone());
        names
            .iter()
            .filter(|name| !is_claude(name))
            .map(|name| {
                let levels = told.as_ref().and_then(|told| told.get(name)).cloned();
                let unsaid = || UNSAID.iter().map(ToString::to_string).collect();
                (name.clone(), levels.unwrap_or_else(unsaid))
            })
            .collect()
    }

    /// The list last read of `setup`, however old: a launch does not wait for another.
    pub(super) fn listed(&self, setup: &Arc<Setup>) -> Option<Arc<Vec<String>>> {
        lock(&self.kept)
            .as_ref()
            .filter(|kept| Arc::ptr_eq(&kept.of, setup))
            .map(|kept| kept.names.clone())
    }

    /// Has the next look at the models ask the proxy again.
    pub(super) fn forget_list(&self) {
        *lock(&self.kept) = None;
    }
}

async fn fetched(setup: &Setup) -> Result<Vec<String>, String> {
    let (mut why, names) = asked(setup, false).await;
    if names.is_some() || setup.speaks == Speaks::Openai {
        return names.ok_or(why);
    }
    // Anthropic's own, and a gateway that is only that, asks for the version.
    let (again, names) = asked(setup, true).await;
    if why.is_empty() {
        why = again;
    }
    names.ok_or(why)
}

/// One look: the names, or why there are none. What the proxy wrote is not in it: it may repeat the key.
async fn asked(setup: &Setup, versioned: bool) -> (String, Option<Vec<String>>) {
    let client = match forward::client(setup.is_local()) {
        Ok(client) => client,
        Err(why) => return (why, None),
    };
    let asking = client
        .get(format!("{}/v1/models", setup.url))
        .timeout(PATIENCE);
    let (asking, path) = if versioned {
        let asking = asking.header("anthropic-version", "2023-06-01");
        (asking, "/v1/messages")
    } else {
        (asking, "/v1/models")
    };
    let mut answer = match forward::with_key(asking, setup, path).send().await {
        Ok(answer) => answer,
        Err(err) => {
            return (
                format!("Your model proxy {}", forward::unreached(&err)),
                None,
            );
        }
    };
    let status = answer.status();
    if !status.is_success() {
        let code = status.as_u16();
        return (
            format!("Your model proxy did not list its models ({code})"),
            None,
        );
    }
    let mut body = Vec::new();
    while let Ok(Some(chunk)) = answer.chunk().await {
        body.extend_from_slice(&chunk);
        if body.len() > BODY_LIMIT {
            break;
        }
    }
    let names = names_in(&body, &setup.key);
    let why = "Your model proxy lists no model dummyPlane can start".to_string();
    (why, (!names.is_empty()).then_some(names))
}

/// The levels the proxy says it honours, where it says any: CLIProxyAPI does, in the list it answers Codex with.
/// Nothing from a proxy that does not.
async fn told(setup: &Setup) -> Levelled {
    let Ok(client) = forward::client(setup.is_local()) else {
        return Levelled::new();
    };
    let asking = client
        .get(format!("{}/v1/models?client_version=1.0.0", setup.url))
        .timeout(PATIENCE);
    let Ok(mut answer) = forward::with_key(asking, setup, "/v1/models").send().await else {
        return Levelled::new();
    };
    let mut body = Vec::new();
    while let Ok(Some(chunk)) = answer.chunk().await {
        body.extend_from_slice(&chunk);
        if body.len() > TOLD_LIMIT {
            return Levelled::new();
        }
    }
    levels_in(&body)
}

fn levels_in(body: &[u8]) -> Levelled {
    let list: Value = serde_json::from_slice(body).unwrap_or_default();
    let models = list["models"].as_array();
    models
        .into_iter()
        .flatten()
        .filter_map(|model| {
            let levels = model["supported_reasoning_levels"].as_array()?;
            let words = levels.iter().filter_map(|level| level["effort"].as_str());
            Some((
                model["slug"].as_str()?.to_string(),
                words.map(ToString::to_string).collect(),
            ))
        })
        .collect()
}

/// The names of a list, either way of talking's: the ones a launch takes, each once, in its order.
fn names_in(body: &[u8], key: &str) -> Vec<String> {
    let list: Value = serde_json::from_slice(body).unwrap_or_default();
    let mut names: Vec<String> = Vec::new();
    for model in list["data"].as_array().into_iter().flatten() {
        let Some(id) = model["id"].as_str() else {
            continue;
        };
        if checked_model(id).is_ok() && !id.contains(key) && !names.iter().any(|name| name == id) {
            names.push(id.to_string());
        }
        if names.len() == MOST {
            break;
        }
    }
    names
}

/// The most a model Claude Code does not know is taken to hold. It would assume 1M tokens, and a long conversation would be
/// refused by the model before Claude Code thought of compacting it. A model it knows keeps its own (its documentation,
/// "Which IDs CLAUDE_CODE_MAX_CONTEXT_TOKENS applies to").
pub const WINDOW_ENV: &str = "CLAUDE_CODE_MAX_CONTEXT_TOKENS";
pub const WINDOW: &str = "200000";

/// What the person's four levels name instead of Claude's models, lightest first. Claude Code calls models by these names
/// too, for its background work and its own sub-agents: on a proxy with no Claude model, each must be one it has.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Levels([Option<String>; 4]);

/// The settings the levels are kept in (`src/app/modelRouterSetting.ts`).
pub const LEVELS_KEY: &str = "agents.modelRouterLevels";
/// Each level's key there, and Claude Code's variable for the model of its rank.
const RANKS: [(&str, &str); 4] = [
    ("faible", "ANTHROPIC_DEFAULT_HAIKU_MODEL"),
    ("moyen", "ANTHROPIC_DEFAULT_SONNET_MODEL"),
    ("eleve", "ANTHROPIC_DEFAULT_OPUS_MODEL"),
    ("extreme", "ANTHROPIC_DEFAULT_FABLE_MODEL"),
];

impl Levels {
    /// From the setting as it is stored: a model's name, or `{ agent, model }`. Only Claude Code's own, and only a model that
    /// is not Claude's: a level moved from one Claude model to another does not change what `opus` means.
    pub fn read(stored: Option<&Value>) -> Self {
        let named = |level: &str| {
            let rung = &stored?["claude"][level];
            let model = match rung.as_str() {
                Some(model) => model,
                None if rung["agent"].as_str() == Some("claude") => rung["model"].as_str()?,
                None => return None,
            };
            let ours = checked_model(model).is_ok() && !is_claude(model);
            ours.then(|| model.to_string())
        };
        Self(RANKS.map(|(level, _)| named(level)))
    }

    /// Claude Code's variables for them.
    pub(super) fn env(&self) -> impl Iterator<Item = (&'static str, &str)> {
        RANKS
            .iter()
            .zip(&self.0)
            .filter_map(|((_, name), model)| Some((*name, model.as_deref()?)))
    }

    /// What stands for the lightest Claude model.
    pub(super) fn light(&self) -> Option<&str> {
        self.0[0].as_deref()
    }

    /// What stands for the model of medium work.
    fn usual(&self) -> Option<&str> {
        self.0[1].as_deref()
    }
}

/// opencode's models, and the two it starts on (its own, and its small one): the proxy's, or the ones the interface names
/// while its list is not known.
pub(super) fn opencode_models(listed: &[String], levels: &Levels) -> (Vec<String>, String, String) {
    let ours: Vec<String> = OPENCODE_MODELS
        .iter()
        .map(|(id, _)| id.to_string())
        .collect();
    let mut names = if listed.is_empty() {
        ours.clone()
    } else {
        listed.to_vec()
    };
    let chosen = |level: Option<&str>, usual: &String| {
        level
            .or_else(|| names.contains(usual).then_some(usual))
            .or_else(|| names.first().map(String::as_str))
            .unwrap_or(usual)
            .to_string()
    };
    let (model, small) = (
        chosen(levels.usual(), &ours[1]),
        chosen(levels.light(), &ours[0]),
    );
    for name in [&model, &small] {
        if !names.contains(name) {
            names.push(name.clone());
        }
    }
    (names, model, small)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::tests::{KEY, answer, stand_in, trial};
    use super::*;

    fn models(
        trial: &super::super::tests::Trial,
        agent: Agent,
    ) -> Result<Option<Vec<String>>, String> {
        tauri::async_runtime::block_on(trial.proxy.models_for(agent))
    }

    /// What CLIProxyAPI 8.1.39 answered, cut: its names have `/` and `:`, and a call that names Anthropic's version gets
    /// others.
    fn cliproxy(sent: &str) -> String {
        let list = if sent.to_ascii_lowercase().contains("anthropic-version") {
            json!({"data":[{"id":"claude-fable-5-dd-los-1.6-tpg","type":"model"}]})
        } else {
            json!({"object":"list","data":[
                {"id":"claude-sonnet-5-6","object":"model","owned_by":"anthropic"},
                {"id":"gpt-6.1-sol","object":"model"},
                {"id":"team/moonshotai/kimi-k3:free","object":"model"},
                {"id":"gpt-6.1-sol","object":"model"},
                {"id":"--dangerous","object":"model"},
                {"id":"x' ; rm","object":"model"},
                {"id":format!("a{KEY}"),"object":"model"},
                {"object":"model"},
            ]})
        };
        answer("200 OK", "", &list.to_string())
    }

    #[test]
    fn the_levels_are_those_the_proxy_says_and_none_from_a_list_that_says_none() {
        let told = levels_in(br#"{"models":[{"slug":"gpt","supported_reasoning_levels":[{"effort":"low"},{"effort":"high"}]},{"slug":"mute","supported_reasoning_levels":[]},{"slug":"other"}]}"#);
        assert_eq!(told["gpt"], ["low", "high"]);
        assert!(told["mute"].is_empty());
        assert!(!told.contains_key("other"));
        assert!(levels_in(br#"{"data":[{"id":"gpt"}]}"#).is_empty());
    }

    #[test]
    fn the_real_names_are_read_and_only_those_a_launch_takes() {
        let (url, heard) = stand_in(cliproxy);
        let trial = trial(&url, Speaks::Both, true);
        let all = [
            "claude-sonnet-5-6",
            "gpt-6.1-sol",
            "team/moonshotai/kimi-k3:free",
        ];
        assert_eq!(models(&trial, Agent::Claude).unwrap().unwrap(), all);
        assert_eq!(models(&trial, Agent::Codex).unwrap().unwrap(), all[1..]);
        assert!(heard.recv().unwrap().contains(&format!("Bearer {KEY}")));
        // Then what levels each takes, asked as Codex asks.
        assert!(heard.recv().unwrap().contains("/v1/models?client_version="));
        let levels = trial
            .proxy
            .levels_of(&["claude-sonnet-5-6".into(), "gpt-6.1-sol".into()]);
        let usual = vec!["low".to_string(), "medium".into(), "high".into()];
        assert_eq!(levels, [("gpt-6.1-sol".to_string(), usual)]);
        // Kept: the second look asked nothing.
        assert!(heard.try_recv().is_err());
        trial.proxy.forget_list();
        models(&trial, Agent::Claude).unwrap();
        assert!(heard.try_recv().is_ok());
    }

    #[test]
    fn off_or_for_a_tool_it_does_not_serve_there_is_no_list() {
        let (url, heard) = stand_in(cliproxy);
        assert_eq!(
            models(&trial(&url, Speaks::Both, false), Agent::Claude),
            Ok(None)
        );
        let one = trial(&url, Speaks::Anthropic, true);
        assert_eq!(models(&one, Agent::Codex), Ok(None));
        assert_eq!(models(&one, Agent::Gemini), Ok(None));
        assert!(heard.try_recv().is_err());
    }

    #[test]
    fn a_gateway_that_asks_for_the_version_is_asked_with_it() {
        let (url, _heard) = stand_in(|sent| {
            if sent.to_ascii_lowercase().contains("anthropic-version") {
                answer("200 OK", "", "{\"data\":[{\"id\":\"claude-opus-5-6\"}]}")
            } else {
                answer("400 Bad Request", "", "{}")
            }
        });
        let trial = trial(&url, Speaks::Anthropic, true);
        assert_eq!(
            models(&trial, Agent::Claude).unwrap().unwrap(),
            ["claude-opus-5-6"]
        );
    }

    #[test]
    fn why_there_is_no_list_is_said_without_what_the_proxy_wrote() {
        let (url, _heard) = stand_in(|_| {
            answer(
                "401 Unauthorized",
                "",
                &format!("{{\"error\":\"bad key {KEY}\"}}"),
            )
        });
        let why = models(&trial(&url, Speaks::Both, true), Agent::Claude).unwrap_err();
        assert_eq!(why, "Your model proxy did not list its models (401)");
    }

    #[test]
    fn the_levels_name_claude_code_s_ranks_only_where_they_are_not_claude_s() {
        let stored = json!({
            "claude": {
                "faible": "gemini-3.8-flash",
                "moyen": { "agent": "claude", "model": "team/moonshotai/kimi-k3:free" },
                "eleve": { "agent": "codex", "model": "gpt-6.1-sol" },
                "extreme": "claude-opus-5-6",
            },
            "codex": { "eleve": "gpt-6.1-sol" },
        });
        let levels = Levels::read(Some(&stored));
        let env: Vec<_> = levels.env().collect();
        assert_eq!(
            env,
            [
                ("ANTHROPIC_DEFAULT_HAIKU_MODEL", "gemini-3.8-flash"),
                (
                    "ANTHROPIC_DEFAULT_SONNET_MODEL",
                    "team/moonshotai/kimi-k3:free"
                ),
            ]
        );
        assert_eq!(Levels::read(None), Levels::default());
        let bad = json!({ "claude": { "faible": "x' ; rm", "moyen": 4 } });
        assert_eq!(Levels::read(Some(&bad)), Levels::default());
    }

    #[test]
    fn opencode_starts_on_what_the_proxy_has() {
        let names = |list: &[&str]| list.iter().map(|name| name.to_string()).collect::<Vec<_>>();
        let none = Levels::default();
        let (all, model, small) = opencode_models(&[], &none);
        assert_eq!(all.len(), OPENCODE_MODELS.len());
        assert_eq!(
            (model.as_str(), small.as_str()),
            (OPENCODE_MODELS[1].0, OPENCODE_MODELS[0].0)
        );
        let (all, model, small) =
            opencode_models(&names(&["gpt-6.1-sol", "gemini-3.8-flash"]), &none);
        assert_eq!(all, ["gpt-6.1-sol", "gemini-3.8-flash"]);
        assert_eq!(
            (model.as_str(), small.as_str()),
            ("gpt-6.1-sol", "gpt-6.1-sol")
        );
        let levels = Levels::read(Some(&json!({ "claude": { "faible": "gemini-3.8-flash" } })));
        let (_, model, small) =
            opencode_models(&names(&["gpt-6.1-sol", "gemini-3.8-flash"]), &levels);
        assert_eq!(
            (model.as_str(), small.as_str()),
            ("gpt-6.1-sol", "gemini-3.8-flash")
        );
    }
}

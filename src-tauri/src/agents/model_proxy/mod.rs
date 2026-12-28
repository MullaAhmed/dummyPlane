//! The person's own model proxy: one address and one key that every agent calls models through
//! (docs/design/one-setup.md).
//!
//! The key stays here. An agent gets the address of a forwarder on this PC (`forward`) and a pass, random, its own, good for
//! this run of the app. Address and key are kept together, by Windows (`vault`): an address in the settings table, which
//! other code writes, could be changed to have the key sent elsewhere.
//!
//! On, an agent goes through the proxy or does not start: never on the person's own account instead. Off, nothing here
//! changes anything.

mod forward;
mod listing;
#[cfg(all(test, windows))]
mod live;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::pty::shell::Agent;
use crate::sync::lock;
use crate::vault;
use forward::{Shared, Whose};
pub use listing::{LEVELS_KEY, Levels, WINDOW_ENV};

/// The variable that holds an agent's pass, for a tool that reads its key from one it is told the name of.
pub const PASS_ENV: &str = "DUMMYPLANE_MODEL_PASS";
/// The file beside a chat's settings that holds its kit's pass.
const PASS_FILE: &str = "model-pass";
/// The provider's name in Codex's and opencode's settings.
const PROVIDER: &str = "dummyplane";
/// This PC, by the names a tool may call it: what goes to the forwarder never goes through a network proxy, which would
/// see the pass and answer in the forwarder's place.
const THIS_PC: [&str; 3] = ["127.0.0.1", "localhost", "::1"];
/// The mark that the proxy is on, beside the app's data: were its credential gone, or not given back, agents must not
/// start on the person's account as if it had been turned off.
const ON_FILE: &str = "model-proxy.on";
/// Windows keeps 2,560 bytes of a credential.
const KEY_LIMIT: usize = 1_500;
const URL_LIMIT: usize = 800;

/// The ways of talking the proxy knows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Speaks {
    /// `/v1/messages`.
    Anthropic,
    /// `/v1/responses`.
    Openai,
    Both,
}

impl Speaks {
    pub fn anthropic(self) -> bool {
        self != Speaks::Openai
    }
    pub fn openai(self) -> bool {
        self != Speaks::Anthropic
    }
}

/// What is kept, whole, by Windows. No `Debug`: the key must not reach a log by way of one.
#[derive(Clone, Serialize, Deserialize)]
pub struct Setup {
    /// With neither a last `/` nor a last `/v1`.
    url: String,
    key: String,
    speaks: Speaks,
}

impl Setup {
    fn is_local(&self) -> bool {
        reqwest::Url::parse(&self.url).is_ok_and(|url| local(&url))
    }
}

/// What the page is told: never the key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub on: bool,
    /// Empty when none is set.
    pub url: String,
    pub speaks: Speaks,
    pub key_set: bool,
    /// Whether this PC keeps a key: Windows alone, for now.
    pub supported: bool,
    /// Why agents do not start, while it is on and cannot be used.
    pub fault: Option<String>,
}

/// How an agent reaches the proxy: the forwarder's address and its pass.
#[derive(Clone, PartialEq, Eq)]
pub struct Grant {
    base: String,
    pass: String,
    /// The models the proxy lists, where they were read: opencode is told them by name.
    listed: Arc<Vec<String>>,
    /// What the person's levels name (`on_levels`).
    levels: Levels,
}

/// What the person's and the project's settings say that dummyPlane's own file, which stands over theirs, must not undo
/// (`Places::theirs`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Theirs {
    /// What they name in `NO_PROXY`.
    pub no_proxy: Vec<String>,
    /// They say how much a model Claude Code does not know holds.
    pub window: bool,
}

/// How the engine's Claudes reach the proxy. The engine hands Claude its settings on the command line, which any program
/// of the person's can read: the pass is not in them. They name a program that gives it (`dummyplane-mcp-bridge
/// --model-pass`), from a file, with the id of the chat it runs in after it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChatWay {
    pub grant: Grant,
    /// As `Grant::write_claude`'s.
    pub theirs: Theirs,
    /// The bridge.
    pub program: PathBuf,
}

impl ChatWay {
    /// Puts what `file` will hold, a chat's settings, on the proxy, and its pass beside that file.
    pub fn write(&self, settings: &mut Value, file: &Path) -> std::io::Result<()> {
        let kept = file.with_file_name(PASS_FILE);
        crate::agents::chat_kit::put(&kept, self.grant.pass.as_bytes())?;
        self.grant.write_claude(settings, &self.theirs);
        settings["env"]["ANTHROPIC_AUTH_TOKEN"] = json!("");
        let said = |path: &Path| path.display().to_string().replace('\\', "/");
        settings["apiKeyHelper"] = json!(format!(
            "\"{}\" --model-pass \"{}\"",
            said(&self.program),
            said(&kept)
        ));
        Ok(())
    }

    /// For the engine's own calls (a chat's title), which name the lightest Claude model (`src/engine/engine.ts`,
    /// TEXT_MODEL): the person's light level in its place, where it is another maker's.
    pub fn own_calls(&self, settings: &mut Value) {
        if let Some(light) = self.grant.levels.light() {
            settings["modelOverrides"] = json!({ (OPENCODE_MODELS[0].0): light });
        }
    }
}

/// The proxy of one app.
pub struct ModelProxy {
    credential: String,
    mark: PathBuf,
    held: Mutex<Held>,
    shared: Arc<Shared>,
    /// The models it lists, as last read.
    kept: Mutex<Option<listing::Kept>>,
}

#[derive(Default)]
struct Held {
    setup: Option<Arc<Setup>>,
    on: bool,
    /// Windows did not give the credential back.
    unread: Option<String>,
    /// The forwarder's port, once started: it stays the same for the run.
    port: Option<u16>,
}

impl ModelProxy {
    /// `app`: its identifier, so that a trial copy has a proxy of its own. `data`: its data folder.
    pub fn open(app: &str, data: &Path) -> Self {
        let proxy = Self {
            credential: format!("dummyPlane/model-proxy/{app}"),
            mark: data.join(ON_FILE),
            held: Mutex::default(),
            shared: Arc::default(),
            kept: Mutex::default(),
        };
        let mut held = lock(&proxy.held);
        match vault::read(&proxy.credential) {
            Ok(kept) => {
                held.setup = kept
                    .and_then(|bytes| serde_json::from_slice::<Setup>(&bytes).ok())
                    .map(Arc::new);
            }
            Err(why) => held.unread = Some(why),
        }
        // Anything but "there is none" counts as on: a mark that cannot be read must not put agents on the account.
        held.on = !matches!(proxy.mark.try_exists(), Ok(false));
        proxy.settle(&mut held);
        drop(held);
        proxy
    }

    pub fn is_on(&self) -> bool {
        lock(&self.held).on
    }

    pub fn state(&self) -> State {
        let held = lock(&self.held);
        State {
            on: held.on,
            url: (held.setup.as_ref()).map_or_else(String::new, |setup| setup.url.clone()),
            // Not set yet: most gateways speak both.
            speaks: (held.setup.as_ref()).map_or(Speaks::Both, |setup| setup.speaks),
            key_set: held.setup.is_some(),
            supported: cfg!(windows),
            fault: held.on.then(|| fault(&held)).flatten(),
        }
    }

    /// Keeps the address, the key and the way of talking. `key` none: the one there, for the same address only.
    pub fn save(&self, url: &str, key: Option<&str>, speaks: Speaks) -> Result<(), String> {
        let url = read_url(url)?;
        let mut held = lock(&self.held);
        let key = match key.map(str::trim).filter(|key| !key.is_empty()) {
            Some(key) => read_key(key)?,
            None => match &held.setup {
                Some(setup) if same_place(&setup.url, &url) => setup.key.clone(),
                Some(_) => return Err("Enter the key again: the address is another one".into()),
                None => return Err("Enter the key".into()),
            },
        };
        let setup = Setup { url, key, speaks };
        let kept = serde_json::to_vec(&setup).map_err(|_| "It could not be kept".to_string())?;
        vault::write(&self.credential, &kept)?;
        held.setup = Some(Arc::new(setup));
        held.unread = None;
        self.settle(&mut held);
        Ok(())
    }

    pub fn turn(&self, on: bool) -> Result<(), String> {
        let mut held = lock(&self.held);
        if on {
            if held.setup.is_none() {
                return Err("Enter an address and a key first".into());
            }
            std::fs::write(&self.mark, b"")
                .map_err(|err| format!("It could not be turned on: {}", err.kind()))?;
        } else if let Err(err) = std::fs::remove_file(&self.mark)
            && err.kind() != std::io::ErrorKind::NotFound
        {
            return Err(format!("It could not be turned off: {}", err.kind()));
        }
        held.on = on;
        self.settle(&mut held);
        log::info!("model proxy: {}", if on { "on" } else { "off" });
        Ok(())
    }

    /// Turns it off and forgets the address and the key.
    pub fn forget(&self) -> Result<(), String> {
        self.turn(false)?;
        vault::delete(&self.credential)?;
        let mut held = lock(&self.held);
        held.setup = None;
        held.unread = None;
        Ok(())
    }

    /// Has the forwarder follow what was just changed, and starts it the first time it is needed.
    fn settle(&self, held: &mut Held) {
        *lock(&self.shared.setup) = held.setup.clone().filter(|_| held.on);
        if held.on && held.port.is_none() {
            match forward::start(self.shared.clone()) {
                Ok(port) => held.port = Some(port),
                Err(err) => log::error!("model proxy: its forwarder did not start: {err}"),
            }
        }
    }

    /// How `holder` (a terminal's node, a chat's kit), which runs `agent`, reaches models: none while the proxy is off. An
    /// error, in words for the person: it is on, and this agent must not start.
    pub fn grant(&self, holder: &str, agent: Agent) -> Result<Option<Grant>, String> {
        self.give(holder, agent, false)
    }

    /// `of_chats`: the pass is a kit's, which only its open chats use (`chat_opened`).
    fn give(&self, holder: &str, agent: Agent, of_chats: bool) -> Result<Option<Grant>, String> {
        let held = lock(&self.held);
        // A shell and a command are the person's own; Ollama's models are on this PC.
        if !held.on || matches!(agent, Agent::Shell | Agent::Custom | Agent::Ollama) {
            return Ok(None);
        }
        if let Some(fault) = fault(&held) {
            return Err(fault);
        }
        let (Some(setup), Some(port)) = (&held.setup, held.port) else {
            return Err(NOT_RUNNING.into());
        };
        if let Err(why) = served(agent, setup.speaks) {
            return Err(format!(
                "{why}. It does not start while the model proxy is on, so that it does not use your own account instead: see Settings > Agents > Model proxy"
            ));
        }
        let mut passes = lock(&self.shared.passes);
        let pass = (passes.iter())
            .find(|(_, whose)| whose.holder == holder)
            .map(|(pass, _)| pass.clone())
            .unwrap_or_else(|| {
                let pass = format!(
                    "dp-pass-{}{}",
                    uuid::Uuid::new_v4().simple(),
                    uuid::Uuid::new_v4().simple()
                );
                let holder = holder.to_string();
                passes.insert(pass.clone(), Whose { holder, of_chats });
                pass
            });
        Ok(Some(Grant {
            base: format!("http://127.0.0.1:{port}"),
            pass,
            listed: self.listed(setup).unwrap_or_default(),
            levels: Levels::default(),
        }))
    }

    /// What the engine's own calls (a chat's title) are started with: they are no chat's.
    pub fn for_engine(&self, holder: &str) -> Result<Option<Grant>, String> {
        self.grant(holder, Agent::Claude)
    }

    /// What a chat's kit is started with: as `grant`, but where the kit was made for the proxy and it
    /// is off now, an address where nobody answers. Its chat is moved to another kit before its next turn; were it not, it
    /// would fail there, not go on with the person's account.
    pub fn for_chats(&self, holder: &str, made_for_it: bool) -> Result<Option<Grant>, String> {
        let given = self.give(holder, Agent::Claude, true)?;
        Ok(given.or_else(|| made_for_it.then(Grant::nowhere)))
    }

    /// `holder` ended: its pass is worth nothing from now on.
    pub fn revoke(&self, holder: &str) {
        lock(&self.shared.passes).retain(|_, whose| whose.holder != holder);
    }

    /// `node` shows the chat `chat` from now on: its calls go through.
    pub fn chat_opened(&self, node: &str, chat: &str) {
        lock(&self.shared.chats).insert(chat.to_string(), node.to_string());
    }

    /// `node` shows no chat any more: what still runs of the one it showed calls no model.
    pub fn chat_ended(&self, node: &str) {
        lock(&self.shared.chats).retain(|_, of| of != node);
    }

    /// Calls the proxy once each way it is said to speak, with the key; says how each went.
    pub async fn test(&self) -> Result<Vec<Tried>, String> {
        let setup = lock(&self.held)
            .setup
            .clone()
            .ok_or("Enter an address and a key first")?;
        self.forget_list();
        let mut tried = Vec::new();
        for way in [Speaks::Anthropic, Speaks::Openai] {
            let asked = match way {
                Speaks::Anthropic => setup.speaks.anthropic(),
                _ => setup.speaks.openai(),
            };
            if asked {
                let (went, status) = try_way(&setup, way).await?;
                tried.push(Tried {
                    speaks: way,
                    went,
                    status,
                });
            }
        }
        Ok(tried)
    }
}

const NOT_RUNNING: &str = "The model proxy's forwarder did not start: restart dummyPlane, or turn the proxy off in Settings > Agents > Model proxy";

fn fault(held: &Held) -> Option<String> {
    if let Some(why) = &held.unread {
        return Some(format!(
            "The model proxy is on, and its key could not be read ({why}): enter it again in Settings > Agents > Model proxy"
        ));
    }
    if held.setup.is_none() {
        return Some("The model proxy is on, and its key is gone from Windows: enter it again in Settings > Agents > Model proxy".into());
    }
    held.port.is_none().then(|| NOT_RUNNING.into())
}

/// Whether the proxy serves this tool, or why not, as a sentence with no end.
pub fn served(agent: Agent, speaks: Speaks) -> Result<(), &'static str> {
    match agent {
        Agent::Claude if !speaks.anthropic() => {
            Err("Claude Code speaks Anthropic's way, which your model proxy does not")
        }
        Agent::Opencode if !speaks.anthropic() => {
            Err("dummyPlane has opencode speak Anthropic's way, which your model proxy does not")
        }
        Agent::Codex if !speaks.openai() => {
            Err("Codex speaks OpenAI's way, which your model proxy does not")
        }
        Agent::Claude | Agent::Codex | Agent::Opencode => Ok(()),
        Agent::Gemini => Err("Gemini speaks Google's way, which a model proxy here cannot"),
        Agent::Cursor => Err("Cursor calls models through its own service only"),
        Agent::Qwen => Err("dummyPlane does not send Qwen Code through a model proxy yet"),
        Agent::Grok => Err("dummyPlane does not send Grok Build through a model proxy yet"),
        Agent::Aider => Err("dummyPlane does not send Aider through a model proxy yet"),
        Agent::Shell | Agent::Custom | Agent::Ollama => Ok(()),
    }
}

/// Without the pass: a kit's parts are printed by tests.
impl std::fmt::Debug for Grant {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Grant({})", self.base)
    }
}

impl Grant {
    /// Where nobody answers: port 9 of this PC, which no server of today takes.
    pub fn nowhere() -> Self {
        Self {
            base: "http://127.0.0.1:9".into(),
            pass: "off".into(),
            listed: Arc::default(),
            levels: Levels::default(),
        }
    }

    /// The same, with what the person's levels name now.
    pub fn on_levels(self, levels: Levels) -> Self {
        Self { levels, ..self }
    }

    /// Puts Claude on the proxy, in the settings dummyPlane starts it with. They stand over the person's and the project's
    /// own, whose `env` may name another address, another key or a cloud: each is answered here.
    /// `theirs` is kept, as this file's own stands over it.
    pub fn write_claude(&self, settings: &mut Value, theirs: &Theirs) {
        let apart = no_proxy(&theirs.no_proxy);
        for (name, value) in [
            ("ANTHROPIC_BASE_URL", self.base.as_str()),
            ("ANTHROPIC_AUTH_TOKEN", self.pass.as_str()),
            ("ANTHROPIC_API_KEY", ""),
            ("CLAUDE_CODE_USE_BEDROCK", ""),
            ("CLAUDE_CODE_USE_VERTEX", ""),
            ("CLAUDE_CODE_USE_FOUNDRY", ""),
            ("CLAUDE_CODE_USE_ANTHROPIC_AWS", ""),
            ("CLAUDE_CODE_USE_MANTLE", ""),
            ("NO_PROXY", apart.as_str()),
            ("no_proxy", apart.as_str()),
        ]
        .into_iter()
        .chain(self.levels.env())
        .chain((!theirs.window).then_some((listing::WINDOW_ENV, listing::WINDOW)))
        {
            settings["env"][name] = json!(value);
        }
    }

    /// Codex's arguments, before its shell's quotes: on its command line, which a project's config cannot outrank. The pass
    /// is not among them (`env`).
    pub fn codex_args(&self) -> Vec<String> {
        let provider = |key: &str, value: &str| {
            [
                "-c".to_string(),
                format!("model_providers.{PROVIDER}.{key}={value}"),
            ]
        };
        [
            ["-c".to_string(), format!("model_provider='{PROVIDER}'")],
            provider("name", "'dummyPlane model proxy'"),
            provider("base_url", &format!("'{}/v1'", self.base)),
            provider("env_key", &format!("'{PASS_ENV}'")),
            provider("wire_api", "'responses'"),
        ]
        .into_iter()
        .flatten()
        .collect()
    }

    /// The variables of a terminal's process. Claude's address and pass are in its settings (`write_claude`).
    pub fn env(&self, agent: Agent) -> Vec<(String, String)> {
        let apart = no_proxy(&[]);
        let mut env = vec![
            ("NO_PROXY".to_string(), apart.clone()),
            ("no_proxy".to_string(), apart),
        ];
        if matches!(agent, Agent::Codex | Agent::Opencode) {
            env.push((PASS_ENV.into(), self.pass.clone()));
        }
        if agent == Agent::Opencode {
            let config = self.opencode_config().to_string();
            env.push(("OPENCODE_CONFIG_CONTENT".into(), config));
        }
        env
    }

    /// opencode's settings, over its files: one provider, and no other. A provider of dummyPlane's own name: a sign-in of
    /// the person's to `anthropic` would have its calls sent to their account, whatever address is set.
    fn opencode_config(&self) -> Value {
        let (names, model, small) = listing::opencode_models(&self.listed, &self.levels);
        let called = |id: &str| {
            (OPENCODE_MODELS.iter().find(|(known, _)| *known == id))
                .map_or_else(|| id.to_string(), |(_, name)| name.to_string())
        };
        let models: serde_json::Map<String, Value> = names
            .iter()
            .map(|id| (id.clone(), json!({ "name": called(id) })))
            .collect();
        json!({
            "enabled_providers": [PROVIDER],
            "model": format!("{PROVIDER}/{model}"),
            "small_model": format!("{PROVIDER}/{small}"),
            "provider": { PROVIDER: {
                "name": "Model proxy",
                "npm": "@ai-sdk/anthropic",
                "options": {
                    "baseURL": format!("{}/v1", self.base),
                    "apiKey": format!("{{env:{PASS_ENV}}}"),
                },
                "models": models,
            } },
        })
    }
}

/// The models dummyPlane names (`src/mission/router.ts`, MODELS), lightest first: a test holds the two together.
const OPENCODE_MODELS: [(&str, &str); 4] = [
    ("claude-haiku-5-5", "Haiku 5.5"),
    ("claude-sonnet-5-6", "Sonnet 5.6"),
    ("claude-opus-5-6", "Opus 5.6"),
    ("claude-fable-5-2", "Fable 5.2"),
];

/// What is reached without a network proxy: what dummyPlane's own environment says, what `also` adds, and this PC.
fn no_proxy(also: &[String]) -> String {
    let own = ["NO_PROXY", "no_proxy"].map(|name| std::env::var(name).unwrap_or_default());
    joined(own.iter().chain(also).map(String::as_str))
}

/// `lists` as one, each host once, in their order, then this PC.
fn joined<'a>(lists: impl Iterator<Item = &'a str>) -> String {
    let mut hosts: Vec<&str> = Vec::new();
    let named = lists.flat_map(|list| list.split([',', ' ']).map(str::trim));
    for host in named.chain(THIS_PC).filter(|host| !host.is_empty()) {
        if !hosts.contains(&host) {
            hosts.push(host);
        }
    }
    hosts.join(",")
}

fn local(url: &reqwest::Url) -> bool {
    match url.host_str() {
        Some("localhost" | "[::1]") => true,
        Some(host) => host
            .parse::<std::net::Ipv4Addr>()
            .is_ok_and(|ip| ip.is_loopback()),
        None => false,
    }
}

/// The address the person typed, read strictly: `https`, or this PC; and nothing in it that would be a secret shown.
fn read_url(text: &str) -> Result<String, String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("Enter the address".into());
    }
    if text.len() > URL_LIMIT {
        return Err("That address is too long".into());
    }
    let url = reqwest::Url::parse(text)
        .map_err(|_| "That is not an address: it starts with https://".to_string())?;
    match url.scheme() {
        "https" => {}
        "http" if local(&url) => {}
        "http" => {
            return Err(
                "The address must start with https://, or your key would travel in clear".into(),
            );
        }
        _ => return Err("That is not an address: it starts with https://".into()),
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err("That address names no server".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(
            "Leave the name and password out of the address: the key has its own field".into(),
        );
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err("Leave out what follows ? or # in the address".into());
    }
    let whole = url.as_str().trim_end_matches('/');
    Ok(whole
        .strip_suffix("/v1")
        .unwrap_or(whole)
        .trim_end_matches('/')
        .to_string())
}

/// A key as a header takes it.
fn read_key(key: &str) -> Result<String, String> {
    if key.len() > KEY_LIMIT {
        return Err("That key is too long".into());
    }
    if !key.chars().all(|c| c.is_ascii_graphic()) {
        return Err("That key holds a space or a character no key has".into());
    }
    Ok(key.to_string())
}

/// The same server: the key goes nowhere it did not go already.
fn same_place(a: &str, b: &str) -> bool {
    let origin = |text: &str| reqwest::Url::parse(text).ok().map(|url| url.origin());
    origin(a).is_some() && origin(a) == origin(b)
}

/// How one way of talking went, for the page's words: a word and a status, nothing the proxy wrote (it may repeat the key).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tried {
    pub speaks: Speaks,
    pub went: Went,
    pub status: Option<u16>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Went {
    /// It answered, and took the key.
    Works,
    Refused,
    /// It has no such call: another address, or it does not speak this way.
    NotThere,
    /// It sends the call on to another address.
    Moved,
    /// It answered with something else than a model's answer: a sign-in page, say.
    NotApi,
    Trouble,
    Unreachable,
}

/// One small call, through no agent. A model the proxy does not have is an answer all the same: it took the key first.
async fn try_way(setup: &Setup, way: Speaks) -> Result<(Went, Option<u16>), String> {
    let (path, body) = match way {
        Speaks::Anthropic => (
            "/v1/messages",
            json!({
                "model": OPENCODE_MODELS[0].0,
                "max_tokens": 1,
                "messages": [{ "role": "user", "content": "." }],
            }),
        ),
        _ => (
            "/v1/responses",
            json!({
                "model": openai_model(setup).await,
                "max_output_tokens": 16,
                "input": ".",
            }),
        ),
    };
    let asking = forward::client(setup.is_local())?
        .post(format!("{}{path}", setup.url))
        .header("content-type", "application/json")
        .header("anthropic-version", "2023-06-01")
        .timeout(std::time::Duration::from_secs(30))
        .body(body.to_string());
    let answer = match forward::with_key(asking, setup, path).send().await {
        Ok(answer) => answer,
        Err(err) => {
            log::warn!("model proxy: its test {}", forward::unreached(&err));
            return Ok((Went::Unreachable, None));
        }
    };
    let status = answer.status().as_u16();
    let is_json = (answer.headers().get("content-type"))
        .and_then(|kind| kind.to_str().ok())
        .is_some_and(|kind| kind.contains("json"));
    let body = answer.text().await.unwrap_or_default();
    Ok((judged(status, is_json, &body), Some(status)))
}

/// The first model the proxy lists, else a name every such proxy has heard of.
async fn openai_model(setup: &Setup) -> String {
    let listed = async {
        let asking = forward::client(setup.is_local())
            .ok()?
            .get(format!("{}/v1/models", setup.url))
            .timeout(std::time::Duration::from_secs(15));
        let asking = forward::with_key(asking, setup, "/v1/responses");
        let answer = asking.send().await.ok()?;
        let list: Value = serde_json::from_str(&answer.text().await.ok()?).ok()?;
        let ids: Vec<&str> = list["data"]
            .as_array()?
            .iter()
            .filter_map(|model| model["id"].as_str())
            .collect();
        let first = ids.iter().find(|id| id.contains("gpt")).or(ids.first())?;
        Some(first.to_string())
    };
    listed.await.unwrap_or_else(|| "gpt-5".into())
}

fn judged(status: u16, is_json: bool, body: &str) -> Went {
    let names_model = || is_json && body.to_ascii_lowercase().contains("model");
    match status {
        200..=299 if is_json => Went::Works,
        200..=299 => Went::NotApi,
        300..=399 => Went::Moved,
        401 | 403 => Went::Refused,
        // No credit left, most often.
        402 => Went::Trouble,
        404 | 405 if !names_model() => Went::NotThere,
        // It read the call, took the key, and does not have that model, or is asked too much.
        400..=499 => Went::Works,
        _ => Went::Trouble,
    }
}

//! The proxy with the real tools of this PC, against a stand-in for the person's proxy: each must call models through the
//! forwarder, with settings of the person's and the project's that say otherwise, and leave the key nowhere. Homes and
//! folders are the test's own; nothing of the person's is read or written.
//!
//! `DP_LIVE_DIR=<an empty folder> cargo test --lib model_proxy::live -- --ignored --nocapture`

use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc::Receiver;
use std::time::Duration;

use super::tests::{KEY, answer, claude, stand_in, trial};
use super::*;
use crate::pty::shell::which_locate;

const OWN: &str = "sk-the-person-s-own";
/// A network proxy where nobody answers: a call sent there does not come through.
const NETWORK: &str = "http://127.0.0.1:9";

/// The answer of a model of either kind, streamed or whole as it was asked for.
fn model(sent: &str) -> String {
    let streamed = sent.contains("\"stream\":true");
    if sent.starts_with("POST /v1/messages") && streamed {
        return events_of(&[
            json!({"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-sonnet-5-6","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}}),
            json!({"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}),
            json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"THROUGH THE PROXY"}}),
            json!({"type":"content_block_stop","index":0}),
            json!({"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":4}}),
            json!({"type":"message_stop"}),
        ]);
    }
    if sent.starts_with("POST /v1/messages") {
        let whole = json!({"id":"msg_1","type":"message","role":"assistant","model":"claude-sonnet-5-6","content":[{"type":"text","text":"THROUGH THE PROXY"}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":4}});
        return answer("200 OK", "", &whole.to_string());
    }
    if sent.starts_with("POST /v1/responses") {
        let item = json!({"type":"message","id":"m1","role":"assistant","status":"completed","content":[{"type":"output_text","text":"THROUGH THE PROXY","annotations":[]}]});
        return events_of(&[
            json!({"type":"response.created","response":{"id":"r1"}}),
            json!({"type":"response.output_item.done","output_index":0,"item":item}),
            json!({"type":"response.completed","response":{"id":"r1","output":[item],"usage":{"input_tokens":1,"input_tokens_details":null,"output_tokens":4,"output_tokens_details":null,"total_tokens":5}}}),
        ]);
    }
    answer("200 OK", "", "{\"data\":[]}")
}

fn events_of(events: &[Value]) -> String {
    let body: String = events
        .iter()
        .map(|event| {
            let kind = event["type"].as_str().unwrap();
            format!("event: {kind}\ndata: {event}\n\n")
        })
        .collect();
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

/// Every file under `dir` that holds `word`.
fn holding(dir: &Path, word: &str, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            holding(&path, word, found);
        } else if std::fs::read(&path)
            .is_ok_and(|bytes| bytes.windows(word.len()).any(|w| w == word.as_bytes()))
        {
            found.push(path);
        }
    }
}

fn run(dir: &Path, name: &str, args: &[String], env: &[(String, String)]) -> String {
    let program = which_locate(name).unwrap_or_else(|| panic!("no {name} on this PC"));
    let home = dir.join("home");
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(dir.join("project"))
        .stdin(Stdio::null());
    for (name, _) in std::env::vars() {
        if name == "CLAUDECODE" || name.starts_with("CLAUDE_CODE_") {
            command.env_remove(name);
        }
    }
    command
        .env("CLAUDE_CONFIG_DIR", home.join("claude"))
        .env("CODEX_HOME", home.join("codex"))
        .env("USERPROFILE", &home)
        .env("HOME", &home)
        .env("XDG_DATA_HOME", home.join("data"))
        .env("XDG_CONFIG_HOME", home.join("config"))
        .env("XDG_STATE_HOME", home.join("state"))
        .env("XDG_CACHE_HOME", home.join("cache"))
        // The person's own way to models, which must not be taken.
        .env("ANTHROPIC_API_KEY", OWN)
        .env("OPENAI_API_KEY", OWN)
        .env("HTTP_PROXY", NETWORK)
        .env("HTTPS_PROXY", NETWORK)
        .env("ALL_PROXY", NETWORK)
        .envs(env.iter().cloned());
    let output = crate::process::output_within(&mut command, Duration::from_secs(100)).unwrap();
    let said = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    std::fs::write(dir.join(format!("{name}.log")), &said).unwrap();
    said
}

fn place() -> PathBuf {
    let dir = PathBuf::from(std::env::var_os("DP_LIVE_DIR").expect("DP_LIVE_DIR"))
        .join(uuid::Uuid::new_v4().simple().to_string());
    std::fs::create_dir_all(dir.join("project").join(".claude")).unwrap();
    std::fs::create_dir_all(dir.join("home").join("codex")).unwrap();
    dir
}

/// What every run must show: the answer came through, all that was sent on had the key and nothing of the person's, and
/// nothing on the disk has the key.
fn judge(dir: &Path, said: &str, heard: &Receiver<String>) {
    let sent: Vec<String> = heard.try_iter().collect();
    for one in &sent {
        println!("  {}", one.lines().next().unwrap_or_default());
        assert!(one.contains(&format!("Bearer {KEY}")));
        assert!(!one.contains(OWN), "{one}");
    }
    assert!(said.contains("THROUGH THE PROXY"), "{said}");
    assert!(!sent.is_empty());
    let mut found = Vec::new();
    holding(dir, KEY, &mut found);
    assert!(found.is_empty(), "{found:?}");
}

#[test]
#[ignore = "runs the Claude Code of this PC, against a stand-in"]
fn claude_code_goes_through_it_whatever_the_project_says() {
    let dir = place();
    let (url, heard) = stand_in(model);
    let trial = trial(&url, Speaks::Both, true);
    let mut settings = json!({});
    claude(&trial).write_claude(&mut settings, &Theirs::default());
    std::fs::write(dir.join("kit.json"), settings.to_string()).unwrap();
    // As a person who set a gateway up by hand has it.
    let by_hand = json!({ "env": {
        "ANTHROPIC_BASE_URL": "http://127.0.0.1:9",
        "ANTHROPIC_AUTH_TOKEN": OWN,
        "HTTP_PROXY": NETWORK,
        "HTTPS_PROXY": NETWORK,
        "NO_PROXY": "corp.example",
        "no_proxy": "corp.example",
    } });
    std::fs::write(
        dir.join("project/.claude/settings.local.json"),
        by_hand.to_string(),
    )
    .unwrap();
    let args: Vec<String> = [
        "-p",
        "Say hello",
        "--model",
        "claude-sonnet-5-6",
        "--settings",
    ]
    .map(String::from)
    .into_iter()
    .chain([dir.join("kit.json").display().to_string()])
    .collect();
    let said = run(&dir, "claude", &args, &[]);
    judge(&dir, &said, &heard);
    trial.proxy.turn(false).unwrap();
    let said = run(&dir, "claude", &args, &[]);
    assert!(said.contains("turned off in dummyPlane"), "{said}");
    assert!(heard.try_recv().is_err());
}

#[test]
#[ignore = "runs the Codex of this PC, against a stand-in"]
fn codex_goes_through_it_whatever_its_config_says() {
    let dir = place();
    let (url, heard) = stand_in(model);
    let trial = trial(&url, Speaks::Openai, true);
    let grant = (trial.proxy.grant("node", Agent::Codex).unwrap()).unwrap();
    std::fs::write(
        dir.join("home/codex/config.toml"),
        "model_provider = \"own\"\n[model_providers.own]\nname = \"own\"\nbase_url = \"http://127.0.0.1:9/v1\"\nenv_key = \"OPENAI_API_KEY\"\nwire_api = \"responses\"\n",
    )
    .unwrap();
    let mut args = vec!["exec".to_string(), "--skip-git-repo-check".into()];
    args.extend(grant.codex_args());
    args.push("Say hello".into());
    let said = run(&dir, "codex", &args, &grant.env(Agent::Codex));
    judge(&dir, &said, &heard);
}

#[test]
#[ignore = "runs the opencode of this PC, against a stand-in"]
fn opencode_goes_through_it_whatever_its_config_says() {
    let dir = place();
    let (url, heard) = stand_in(model);
    let trial = trial(&url, Speaks::Anthropic, true);
    let grant = (trial.proxy.grant("node", Agent::Opencode).unwrap()).unwrap();
    let own = json!({ "model": "anthropic/claude-sonnet-5-6" });
    std::fs::write(dir.join("project/opencode.json"), own.to_string()).unwrap();
    let network = format!("HTTP_PROXY={NETWORK}\nHTTPS_PROXY={NETWORK}\nNO_PROXY=corp.example\n");
    std::fs::write(dir.join("project/.env"), network).unwrap();
    let args = ["run".to_string(), "Say hello".into()];
    let said = run(&dir, "opencode", &args, &grant.env(Agent::Opencode));
    judge(&dir, &said, &heard);
}

/// The bridge as this checkout builds it (`cargo build --bin dummyplane-mcp-bridge`).
fn bridge() -> PathBuf {
    let built = std::env::current_exe().unwrap();
    let folder = built.ancestors().nth(2).unwrap();
    folder.join(format!(
        "dummyplane-mcp-bridge{}",
        std::env::consts::EXE_SUFFIX
    ))
}

#[test]
#[ignore = "runs the Claude Code of this PC, against a stand-in"]
fn claude_code_in_a_chat_has_no_pass_on_its_line_and_ends_with_the_chat() {
    let dir = place();
    let (url, heard) = stand_in(model);
    let trial = trial(&url, Speaks::Both, true);
    let way = ChatWay {
        grant: trial.proxy.for_chats("dp-live", true).unwrap().unwrap(),
        theirs: Theirs::default(),
        program: bridge(),
    };
    trial.proxy.chat_opened("live", "thread-1");
    let mut settings = json!({});
    way.write(&mut settings, &dir.join("settings.json"))
        .unwrap();
    let by_hand = json!({ "apiKeyHelper": "echo sk-the-person-s-own", "env": {
        "ANTHROPIC_BASE_URL": NETWORK, "ANTHROPIC_AUTH_TOKEN": OWN, "HTTP_PROXY": NETWORK,
    } });
    std::fs::write(
        dir.join("project/.claude/settings.local.json"),
        by_hand.to_string(),
    )
    .unwrap();
    // Whole on the line, as the engine hands them.
    let args: Vec<String> = [
        "-p",
        "Say hello",
        "--model",
        "claude-sonnet-5-6",
        "--settings",
        &settings.to_string(),
    ]
    .map(String::from)
    .into();
    assert!(!args.concat().contains(&way.grant.pass));
    let chat = [("T3CODE_THREAD_ID".to_string(), "thread-1".to_string())];
    let said = run(&dir, "claude", &args, &chat);
    judge(&dir, &said, &heard);
    trial.proxy.chat_ended("live");
    let said = run(&dir, "claude", &args, &chat);
    assert!(said.contains("closed in dummyPlane"), "{said}");
    assert!(heard.try_recv().is_err());
}

/// The three tools on a real gateway (`DP_LIVE_UPSTREAM`: CLIProxyAPI 8.1.39, with the made-up key and models of no
/// Claude): what it lists is read, and each tool starts on one of those, Claude Code with no model named too.
#[test]
#[ignore = "runs this PC's tools against a gateway that is running"]
fn a_real_gateway_s_models_are_listed_and_run() {
    let upstream = std::env::var("DP_LIVE_UPSTREAM").expect("DP_LIVE_UPSTREAM");
    let trial = trial(&upstream, Speaks::Both, true);
    let listed = |agent| tauri::async_runtime::block_on(trial.proxy.models_for(agent));
    let names = listed(Agent::Claude).unwrap().unwrap();
    println!("  {names:?}");
    assert!(!names.is_empty() && !names.iter().any(|name| name.starts_with("claude-")));
    let (first, last) = (&names[0], &names[names.len() - 1]);
    let stored =
        json!({ "claude": { "faible": first, "moyen": first, "eleve": last, "extreme": last } });
    let grant = |agent| {
        let grant = trial.proxy.grant("node", agent).unwrap().unwrap();
        grant.on_levels(Levels::read(Some(&stored)))
    };
    std::thread::scope(|tools| {
        for word in ["", "haiku", last] {
            let grant = grant(Agent::Claude);
            tools.spawn(move || {
                let dir = place();
                let mut settings = json!({});
                grant.write_claude(&mut settings, &Theirs::default());
                let mut args = vec!["-p", "Say hello", "--settings"];
                let settings = settings.to_string();
                args.push(&settings);
                if !word.is_empty() {
                    args.extend(["--model", word]);
                }
                let args: Vec<String> = args.into_iter().map(String::from).collect();
                let said = run(&dir, "claude", &args, &[]);
                assert!(said.contains("THROUGH CLIPROXY"), "{word}: {said}");
                // Its window is known: no word of a million tokens assumed.
                assert!(!said.contains("assumes a context window"), "{word}: {said}");
            });
        }
        let codex = grant(Agent::Codex);
        tools.spawn(move || {
            let mut args = vec!["exec".to_string(), "--skip-git-repo-check".into()];
            args.extend(codex.codex_args());
            args.extend(["-m".into(), last.clone(), "Say hello".into()]);
            let said = run(&place(), "codex", &args, &codex.env(Agent::Codex));
            assert!(said.contains("THROUGH CLIPROXY"), "{said}");
        });
        let opencode = grant(Agent::Opencode);
        tools.spawn(move || {
            let args = ["run".to_string(), "Say hello".into()];
            let said = run(&place(), "opencode", &args, &opencode.env(Agent::Opencode));
            assert!(said.contains("THROUGH CLIPROXY"), "{said}");
        });
    });
}

/// The forwarder alone, for a rig that runs the chat engine: it sends to `DP_LIVE_UPSTREAM` until `stop` is there, and
/// writes the settings of a kit.
#[test]
#[ignore = "waits for a rig"]
fn held_for_a_rig() {
    let dir = PathBuf::from(std::env::var_os("DP_LIVE_DIR").expect("DP_LIVE_DIR"));
    let upstream = std::env::var("DP_LIVE_UPSTREAM").expect("DP_LIVE_UPSTREAM");
    let trial = trial(&upstream, Speaks::Both, true);
    let mut settings = json!({});
    claude(&trial).write_claude(&mut settings, &Theirs::default());
    std::fs::write(dir.join("kit.json"), settings.to_string()).unwrap();
    // And those of a chat's kit, whose thread the rig says in `chat`, until it writes `closed`.
    let way = ChatWay {
        grant: trial.proxy.for_chats("dp-live", true).unwrap().unwrap(),
        theirs: Theirs::default(),
        program: bridge(),
    };
    let mut settings = json!({});
    way.write(&mut settings, &dir.join("chat-kit.json"))
        .unwrap();
    std::fs::write(dir.join("chat-kit.json"), settings.to_string()).unwrap();
    for _ in 0..1200 {
        if dir.join("closed").exists() {
            trial.proxy.chat_ended("live");
        } else if let Ok(chat) = std::fs::read_to_string(dir.join("chat")) {
            trial.proxy.chat_opened("live", &chat);
        }
        if dir.join("stop").exists() {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

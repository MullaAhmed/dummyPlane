//! The proxy against a stand-in for the person's, on loopback, with a made-up key.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::mpsc::{Receiver, channel};

use super::*;

pub const KEY: &str = "sk-made-up-key-for-tests-0123456789";

/// A stand-in proxy: answers each call with `reply` (a whole HTTP answer), and tells what it was sent.
pub fn stand_in(reply: impl Fn(&str) -> String + Send + 'static) -> (String, Receiver<String>) {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let (told, heard) = channel();
    std::thread::spawn(move || {
        for conn in listener.incoming() {
            let Ok(mut conn) = conn else { continue };
            let sent = whole(&mut conn);
            let answer = reply(&sent);
            if told.send(sent).is_err() {
                return;
            }
            let _ = conn.write_all(answer.as_bytes());
        }
    });
    (url, heard)
}

/// A request or an answer with a `Content-Length`, whole.
fn whole(conn: &mut TcpStream) -> String {
    let mut reader = BufReader::new(conn);
    let mut head = String::new();
    while !head.ends_with("\r\n\r\n") {
        if reader.read_line(&mut head).unwrap_or(0) == 0 {
            return head;
        }
    }
    let length = head
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, value)| value.trim().parse().ok())
        .unwrap_or(0);
    let mut body = vec![0; length];
    reader.read_exact(&mut body).unwrap();
    head + &String::from_utf8(body).unwrap()
}

pub fn answer(status: &str, headers: &str, body: &str) -> String {
    format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n{body}",
        body.len()
    )
}

/// A proxy set up by hand, so that the tests write no credential of this PC.
pub struct Trial {
    pub proxy: ModelProxy,
    dir: tempfile::TempDir,
}

pub fn trial(url: &str, speaks: Speaks, on: bool) -> Trial {
    let dir = tempfile::tempdir().unwrap();
    let proxy = ModelProxy {
        credential: "unused".into(),
        mark: dir.path().join(ON_FILE),
        held: Mutex::default(),
        shared: Arc::default(),
        kept: Mutex::default(),
    };
    lock(&proxy.held).setup = Some(Arc::new(Setup {
        url: read_url(url).unwrap(),
        key: KEY.into(),
        speaks,
    }));
    if on {
        proxy.turn(true).unwrap();
    }
    Trial { proxy, dir }
}

pub fn claude(trial: &Trial) -> Grant {
    (trial.proxy.grant("node", Agent::Claude).unwrap()).expect("on")
}

/// A call to the forwarder, as an agent's tool makes one; what came back, whole.
fn call(grant: &Grant, method: &str, path: &str, headers: &str, body: &str) -> String {
    let address = grant.base.strip_prefix("http://").unwrap();
    let mut conn = TcpStream::connect(address).unwrap();
    write!(
        conn,
        "{method} {path} HTTP/1.1\r\nHost: {address}\r\nContent-Length: {}\r\n{headers}\r\n{body}",
        body.len()
    )
    .unwrap();
    let mut back = String::new();
    conn.read_to_string(&mut back).unwrap();
    back
}

fn bearer(grant: &Grant) -> String {
    format!("Authorization: Bearer {}\r\n", grant.pass)
}

#[test]
fn a_call_goes_on_with_the_key_in_place_of_the_pass() {
    let (url, heard) = stand_in(|_| answer("200 OK", "request-id: r1\r\n", "{\"ok\":1}"));
    let trial = trial(&format!("{url}/gateway/v1/"), Speaks::Anthropic, true);
    let grant = claude(&trial);
    let headers = format!(
        "{}anthropic-beta: a,b\r\nCookie: c=1\r\nx-api-key: sk-the-person-s-own\r\n",
        bearer(&grant)
    );
    let back = call(
        &grant,
        "POST",
        "/v1/messages?beta=true",
        &headers,
        "{\"q\":1}",
    );
    assert!(back.starts_with("HTTP/1.1 200 OK"), "{back}");
    assert!(
        back.contains("{\"ok\":1}") && back.contains("request-id: r1"),
        "{back}"
    );
    let sent = heard.recv().unwrap();
    assert!(
        sent.starts_with("POST /gateway/v1/messages?beta=true HTTP/1.1"),
        "{sent}"
    );
    assert!(
        sent.contains(&format!("authorization: Bearer {KEY}")),
        "{sent}"
    );
    assert!(sent.contains(&format!("x-api-key: {KEY}")), "{sent}");
    assert!(sent.contains("anthropic-beta: a,b") && sent.ends_with("{\"q\":1}"));
    for other in [grant.pass.as_str(), "sk-the-person-s-own", "c=1"] {
        assert!(!sent.contains(other), "{other}: {sent}");
    }
}

#[test]
fn without_a_pass_of_this_run_nothing_is_sent() {
    let (url, heard) = stand_in(|_| answer("200 OK", "", "{}"));
    let trial = trial(&url, Speaks::Both, true);
    let grant = claude(&trial);
    for headers in [
        String::new(),
        "Authorization: Bearer nope\r\n".into(),
        // Even who knows the key: it is not a pass.
        format!("x-api-key: {KEY}\r\n"),
        // A page of the web, with a pass or none.
        format!("{}Origin: https://evil.example\r\n", bearer(&grant)),
    ] {
        let back = call(&grant, "POST", "/v1/messages", &headers, "{}");
        assert!(back.starts_with("HTTP/1.1 4"), "{headers}: {back}");
        assert!(
            !back.contains("401"),
            "a tool would ask for a sign-in: {back}"
        );
    }
    // Another name for this port (DNS rebinding).
    let address = grant.base.strip_prefix("http://").unwrap();
    let mut conn = TcpStream::connect(address).unwrap();
    let auth = bearer(&grant);
    write!(
        conn,
        "GET /v1/models HTTP/1.1\r\nHost: evil.example\r\n{auth}\r\n"
    )
    .unwrap();
    let mut back = String::new();
    conn.read_to_string(&mut back).unwrap();
    assert!(back.starts_with("HTTP/1.1 403"), "{back}");
    // A path the key may open, and an agent must not.
    let back = call(&grant, "POST", "/key/generate", &auth, "{}");
    assert!(back.starts_with("HTTP/1.1 404"), "{back}");
    // An agent that ended.
    trial.proxy.revoke("node");
    let back = call(&grant, "POST", "/v1/messages", &auth, "{}");
    assert!(back.contains("does not know this agent"), "{back}");
    assert!(heard.try_recv().is_err(), "something was sent on");
}

#[test]
fn what_the_proxy_answers_never_holds_the_key() {
    let (url, _heard) = stand_in(|sent| {
        if sent.contains("whoami") {
            answer("401 Unauthorized", "", &format!("{{\"bad\":\"{KEY}\"}}"))
        } else if sent.contains("moved") {
            answer(
                "307 Moved",
                &format!("Location: https://evil.example/{KEY}\r\n"),
                "",
            )
        } else {
            answer(
                "400 Bad",
                &format!("x-echo: {KEY}\r\n"),
                &format!("{{\"bad\":\"{KEY}\"}}"),
            )
        }
    });
    let trial = trial(&url, Speaks::Anthropic, true);
    let grant = claude(&trial);
    for body in ["whoami", "moved", "other"] {
        let back = call(&grant, "POST", "/v1/messages", &bearer(&grant), body);
        assert!(!back.contains(KEY), "{body}: {back}");
        assert!(!back.contains("evil.example"), "{body}: {back}");
        assert!(!back.starts_with("HTTP/1.1 401"), "{body}: {back}");
    }
}

#[test]
fn off_a_running_agent_is_refused_in_words_and_a_new_one_is_left_as_it_was() {
    let (url, heard) = stand_in(|_| answer("200 OK", "", "{}"));
    let trial = trial(&url, Speaks::Both, true);
    let grant = claude(&trial);
    trial.proxy.turn(false).unwrap();
    let back = call(&grant, "POST", "/v1/messages", &bearer(&grant), "{}");
    assert!(back.contains("turned off in dummyPlane"), "{back}");
    assert!(heard.try_recv().is_err());
    for agent in [Agent::Claude, Agent::Codex, Agent::Gemini] {
        assert!(trial.proxy.grant("n2", agent).unwrap().is_none());
    }
    // A kit made for the proxy goes nowhere rather than to the person's account.
    assert_eq!(
        trial.proxy.for_chats("dp-1", true).unwrap(),
        Some(Grant::nowhere())
    );
    assert_eq!(trial.proxy.for_chats("dp-1", false).unwrap(), None);
    // On again: the same address and the same pass, for the agents that run.
    trial.proxy.turn(true).unwrap();
    assert!(claude(&trial) == grant);
}

#[test]
fn a_proxy_that_does_not_answer_is_an_error_of_the_agent() {
    // A port nobody listens on any more.
    let gone = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = gone.local_addr().unwrap().port();
    drop(gone);
    let trial = trial(&format!("http://127.0.0.1:{port}"), Speaks::Both, true);
    let grant = claude(&trial);
    let back = call(&grant, "POST", "/v1/messages", &bearer(&grant), "{}");
    assert!(back.starts_with("HTTP/1.1 502"), "{back}");
    assert!(back.contains("did not use your own account"), "{back}");
}

#[test]
fn an_agent_it_does_not_serve_does_not_start() {
    let trial = trial("https://gateway.example", Speaks::Anthropic, true);
    for agent in [Agent::Codex, Agent::Gemini, Agent::Cursor, Agent::Aider] {
        let why = trial.proxy.grant("node", agent).unwrap_err();
        assert!(
            why.contains("does not start while the model proxy is on"),
            "{why}"
        );
        assert!(!why.contains(KEY));
    }
    for agent in [Agent::Shell, Agent::Custom, Agent::Ollama] {
        assert!(trial.proxy.grant("node", agent).unwrap().is_none());
    }
}

#[test]
fn on_with_its_key_gone_nothing_starts() {
    let trial = trial("https://gateway.example", Speaks::Both, true);
    lock(&trial.proxy.held).setup = None;
    assert!(trial.proxy.grant("node", Agent::Claude).is_err());
    assert!(trial.proxy.for_chats("dp-1", false).is_err());
    assert!(trial.proxy.state().fault.is_some());
    // The mark outlives the app, so that the next start does not take it for off.
    assert!(trial.dir.path().join(ON_FILE).is_file());
}

#[test]
fn an_address_is_https_or_this_pc_and_holds_no_secret() {
    for (typed, kept) in [
        (" https://gw.example ", "https://gw.example"),
        ("https://gw.example/v1/", "https://gw.example"),
        ("https://gw.example/llm/v1", "https://gw.example/llm"),
        ("http://localhost:4000", "http://localhost:4000"),
        ("http://127.0.0.1:4000/v1", "http://127.0.0.1:4000"),
        ("http://[::1]:4000", "http://[::1]:4000"),
    ] {
        assert_eq!(read_url(typed).as_deref(), Ok(kept));
    }
    for wrong in [
        "",
        "gw.example",
        "http://gw.example",
        "http://127.0.0.1.evil.example",
        "http://localhost.evil.example",
        "http://10.0.0.2:4000",
        "https://me:secret@gw.example",
        "https://gw.example/?key=secret",
        "https://gw.example/#secret",
        "file:///C:/x",
    ] {
        let why = read_url(wrong).unwrap_err();
        assert!(!why.contains("secret"), "{why}");
    }
}

#[test]
fn a_new_address_asks_for_the_key_again() {
    let trial = trial("https://gw.example", Speaks::Both, false);
    let why = trial
        .proxy
        .save("https://other.example", None, Speaks::Both);
    assert!(why.unwrap_err().contains("key again"));
    assert!(same_place("https://gw.example/a", "https://gw.example/b"));
    assert!(!same_place("https://gw.example", "https://gw.example:8443"));
    assert!(read_key("two words").is_err() && read_key("a\nb").is_err());
}

#[test]
fn nothing_shown_or_printed_holds_the_key_or_a_pass() {
    let trial = trial("https://gw.example", Speaks::Both, true);
    let grant = claude(&trial);
    let state = serde_json::to_string(&trial.proxy.state()).unwrap();
    assert!(
        state.contains("\"keySet\":true") && !state.contains(KEY),
        "{state}"
    );
    assert!(!format!("{grant:?}").contains(&grant.pass));
    // What is typed into a shell names the variable, never what it holds.
    let line = grant.codex_args().join(" ");
    assert!(
        line.contains(PASS_ENV) && !line.contains(&grant.pass),
        "{line}"
    );
    let env = grant.env(Agent::Opencode);
    let (_, config) = (env.iter())
        .find(|(name, _)| name == "OPENCODE_CONFIG_CONTENT")
        .unwrap();
    assert!(
        config.contains(PASS_ENV) && !config.contains(&grant.pass),
        "{config}"
    );
}

#[test]
fn claude_s_settings_answer_every_other_way_out() {
    let trial = trial("https://gw.example", Speaks::Both, true);
    let grant = claude(&trial);
    let mut settings = json!({ "env": { "KEPT": "1", "ANTHROPIC_API_KEY": "sk-own" } });
    let theirs = Theirs {
        no_proxy: vec!["corp.example, localhost".into()],
        window: false,
    };
    grant.write_claude(&mut settings, &theirs);
    let env = &settings["env"];
    assert_eq!(env["ANTHROPIC_BASE_URL"], grant.base.as_str());
    assert_eq!(env["ANTHROPIC_AUTH_TOKEN"], grant.pass.as_str());
    assert_eq!(env["ANTHROPIC_API_KEY"], "");
    assert_eq!(env["CLAUDE_CODE_USE_BEDROCK"], "");
    assert_eq!(env["KEPT"], "1");
    // Over a network proxy the project names: the forwarder is reached directly, and what they had stays.
    for name in ["NO_PROXY", "no_proxy"] {
        let apart: Vec<&str> = env[name].as_str().unwrap().split(',').collect();
        for host in ["corp.example", "localhost", "127.0.0.1", "::1"] {
            assert_eq!(
                apart.iter().filter(|it| **it == host).count(),
                1,
                "{apart:?}"
            );
        }
    }
}

#[test]
fn every_tool_reaches_the_forwarder_without_a_network_proxy() {
    assert_eq!(
        joined(["", " a.example ,::1", "a.example b"].into_iter()),
        "a.example,::1,b,127.0.0.1,localhost"
    );
    let trial = trial("https://gw.example", Speaks::Both, true);
    let grant = claude(&trial);
    for agent in [Agent::Claude, Agent::Codex, Agent::Opencode] {
        let env = grant.env(agent);
        for name in ["NO_PROXY", "no_proxy"] {
            let (_, hosts) = env.iter().find(|(it, _)| it == name).unwrap();
            assert!(
                THIS_PC
                    .iter()
                    .all(|host| hosts.split(',').any(|it| it == *host)),
                "{hosts}"
            );
        }
    }
}

/// A connection to the forwarder that says `text` and stays.
fn stays(grant: &Grant, text: &str) -> TcpStream {
    let mut conn = TcpStream::connect(grant.base.strip_prefix("http://").unwrap()).unwrap();
    conn.write_all(text.as_bytes()).unwrap();
    conn
}

#[test]
fn connections_that_say_nothing_keep_no_agent_out_and_are_closed() {
    let (url, _heard) = stand_in(|_| answer("200 OK", "", "{\"ok\":1}"));
    let trial = trial(&url, Speaks::Both, true);
    let grant = claude(&trial);
    let began = std::time::Instant::now();
    let mut silent: Vec<TcpStream> = (0..300).map(|_| stays(&grant, "POST /v1")).collect();
    let back = call(&grant, "POST", "/v1/messages", &bearer(&grant), "{}");
    assert!(back.starts_with("HTTP/1.1 200"), "{back}");
    // The last of them too, though it says a little more all the time.
    let last = silent.last_mut().unwrap();
    last.set_read_timeout(Some(std::time::Duration::from_millis(500)))
        .unwrap();
    loop {
        let more = last.write_all(b"x");
        match last.read(&mut [0; 16]) {
            Err(err)
                if more.is_ok()
                    && matches!(
                        err.kind(),
                        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                    ) => {}
            _ => break,
        }
        assert!(began.elapsed().as_secs() < 20, "still open");
    }
}

/// What came back on `conn` until the forwarder said that no more comes.
fn told(conn: &mut TcpStream) -> String {
    conn.set_read_timeout(Some(std::time::Duration::from_secs(5)))
        .unwrap();
    let mut back = String::new();
    conn.read_to_string(&mut back).unwrap();
    back
}

#[test]
fn refused_connections_that_never_close_keep_no_agent_out() {
    let (url, _heard) = stand_in(|_| answer("200 OK", "", "{\"ok\":1}"));
    let trial = trial(&url, Speaks::Both, true);
    let grant = claude(&trial);
    let address = grant.base.strip_prefix("http://").unwrap();
    let ask = format!("POST /v1/messages HTTP/1.1\r\nHost: {address}\r\n\r\n");
    let mut kept: Vec<TcpStream> = (0..300).map(|_| stays(&grant, &ask)).collect();
    let began = std::time::Instant::now();
    let back = call(&grant, "POST", "/v1/messages", &bearer(&grant), "{}");
    assert!(back.starts_with("HTTP/1.1 200"), "{back}");
    eprintln!("an agent beside 300 refused ones: {:?}", began.elapsed());
    let back = told(kept.last_mut().unwrap());
    assert!(back.contains("does not know this agent"), "{back}");
}

#[test]
fn agents_answered_that_never_close_give_their_places_back() {
    let (url, _heard) = stand_in(|_| answer("200 OK", "", "{\"ok\":1}"));
    let trial = trial(&url, Speaks::Both, true);
    let grant = claude(&trial);
    let address = grant.base.strip_prefix("http://").unwrap();
    let ask = format!(
        "GET /none HTTP/1.1\r\nHost: {address}\r\n{}\r\n",
        bearer(&grant)
    );
    let mut kept: Vec<TcpStream> = (0..300).map(|_| stays(&grant, &ask)).collect();
    for conn in &mut kept {
        let back = told(conn);
        assert!(back.contains("404") || back.contains("503"), "{back}");
    }
    let began = std::time::Instant::now();
    let mut refused = 0;
    while !call(&grant, "POST", "/v1/messages", &bearer(&grant), "{}").starts_with("HTTP/1.1 200") {
        refused += 1;
        assert!(began.elapsed().as_secs() < 5, "still full");
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    eprintln!(
        "an agent after 300 that stay: {refused} refusals, {:?}",
        began.elapsed()
    );
}

#[test]
fn an_agent_that_leaves_ends_its_call_at_the_proxy() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let trial = trial(&url, Speaks::Both, true);
    let grant = claude(&trial);
    let address = grant.base.strip_prefix("http://").unwrap();
    // Before a word of the answer, and in the middle of it.
    for begun in [false, true] {
        let agent = stays(
            &grant,
            &format!(
                "POST /v1/messages HTTP/1.1\r\nHost: {address}\r\n{}Content-Length: 2\r\n\r\n{{}}",
                bearer(&grant)
            ),
        );
        let (mut upstream, _) = listener.accept().unwrap();
        whole(&mut upstream);
        if begun {
            upstream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nsome")
                .unwrap();
        }
        upstream
            .set_read_timeout(Some(std::time::Duration::from_millis(600)))
            .unwrap();
        assert!(
            upstream.read(&mut [0; 8]).is_err(),
            "dropped while its agent waits"
        );
        drop(agent);
        upstream
            .set_read_timeout(Some(std::time::Duration::from_secs(5)))
            .unwrap();
        match upstream.read(&mut [0; 8]) {
            Ok(0) => {}
            Err(err) if err.kind() == std::io::ErrorKind::ConnectionReset => {}
            other => panic!("the call goes on: {other:?}"),
        }
    }
}

#[test]
fn an_answer_compressed_unasked_is_refused() {
    let (url, heard) = stand_in(|sent| {
        let coding = if sent.contains("plain") {
            "identity"
        } else {
            "gzip"
        };
        answer(
            "200 OK",
            &format!("Content-Encoding: {coding}\r\n"),
            "{\"in\":1}",
        )
    });
    let trial = trial(&url, Speaks::Both, true);
    let grant = claude(&trial);
    let headers = format!("{}Accept-Encoding: gzip\r\n", bearer(&grant));
    let back = call(&grant, "POST", "/v1/messages", &headers, "{}");
    assert!(
        back.starts_with("HTTP/1.1 502") && back.contains("compressed"),
        "{back}"
    );
    assert!(!back.contains("{\"in\":1}"), "{back}");
    assert!(
        !heard
            .recv()
            .unwrap()
            .to_lowercase()
            .contains("accept-encoding")
    );
    let back = call(&grant, "POST", "/v1/messages", &headers, "plain");
    assert!(back.contains("{\"in\":1}"), "{back}");
}

#[test]
fn a_test_says_how_each_way_went_and_nothing_the_proxy_wrote() {
    let (url, heard) = stand_in(|sent| {
        if sent.starts_with("POST /v1/messages") {
            answer("200 OK", "", "{\"type\":\"message\"}")
        } else if sent.starts_with("GET /v1/models") {
            answer("200 OK", "", "{\"data\":[{\"id\":\"gpt-x\"}]}")
        } else {
            answer("401 Unauthorized", "", &format!("{{\"m\":\"{KEY}\"}}"))
        }
    });
    let trial = trial(&url, Speaks::Both, false);
    let tried = tauri::async_runtime::block_on(trial.proxy.test()).unwrap();
    let went: Vec<_> = tried.iter().map(|one| (one.speaks, one.went)).collect();
    assert_eq!(
        went,
        [
            (Speaks::Anthropic, Went::Works),
            (Speaks::Openai, Went::Refused)
        ]
    );
    assert!(!serde_json::to_string(&tried).unwrap().contains(KEY));
    let asked: Vec<String> = heard.try_iter().collect();
    assert!(asked.last().unwrap().contains("\"model\":\"gpt-x\""));
}

#[test]
fn an_answer_is_judged_by_its_status_and_kind() {
    let judge = |status, body: &str| judged(status, body.starts_with('{'), body);
    assert_eq!(judge(200, "{}"), Went::Works);
    assert_eq!(judge(200, "<html>"), Went::NotApi);
    assert_eq!(judge(302, ""), Went::Moved);
    assert_eq!(judge(403, "{}"), Went::Refused);
    assert_eq!(judge(404, "{\"error\":\"unknown Model\"}"), Went::Works);
    assert_eq!(judge(404, "{\"detail\":\"Not Found\"}"), Went::NotThere);
    assert_eq!(judge(429, "{}"), Went::Works);
    assert_eq!(judge(503, ""), Went::Trouble);
}

/// opencode is told the models by name: the ones the interface names (`src/mission/router.ts`).
#[test]
fn opencode_s_models_are_the_interface_s() {
    let router = include_str!("../../../../src/mission/router.ts");
    for (id, name) in OPENCODE_MODELS {
        let line = format!("model: \"{id}\", modelLabel: \"{name}\"");
        assert!(router.contains(&line), "{line}");
    }
}

/// The real store of this PC, under a name of the test's own.
#[cfg(windows)]
#[test]
fn it_is_kept_by_windows_and_forgotten() {
    let dir = tempfile::tempdir().unwrap();
    let app = format!("test-{}", uuid::Uuid::new_v4().simple());
    let proxy = ModelProxy::open(&app, dir.path());
    assert!(!proxy.state().key_set && !proxy.is_on());
    assert!(proxy.turn(true).is_err());
    proxy
        .save("https://gw.example/v1", Some(KEY), Speaks::Both)
        .unwrap();
    proxy.turn(true).unwrap();
    let again = ModelProxy::open(&app, dir.path());
    assert!(again.is_on() && again.state().key_set);
    assert_eq!(again.state().url, "https://gw.example");
    // The same address, another way: the key there is kept.
    again
        .save("https://gw.example", None, Speaks::Openai)
        .unwrap();
    again.forget().unwrap();
    let last = ModelProxy::open(&app, dir.path());
    assert!(!last.is_on() && !last.state().key_set);
}

#[test]
fn a_chat_s_pass_ends_with_the_chat() {
    let (url, heard) = stand_in(|_| answer("200 OK", "", "{}"));
    let trial = trial(&url, Speaks::Both, true);
    let kit = trial.proxy.for_chats("dp-1", true).unwrap().unwrap();
    let ask = |chat: &str| {
        let headers = format!("Authorization: Bearer {}{chat}\r\n", kit.pass);
        call(&kit, "POST", "/v1/messages", &headers, "{}")
    };
    // Said to be open a moment after its first call.
    std::thread::scope(|scope| {
        let first = scope.spawn(|| ask(".thread-1"));
        std::thread::sleep(std::time::Duration::from_millis(300));
        trial.proxy.chat_opened("node-1", "thread-1");
        assert!(first.join().unwrap().starts_with("HTTP/1.1 200"));
    });
    trial.proxy.chat_opened("node-2", "thread-2");
    trial.proxy.chat_ended("node-1");
    for closed in [".thread-1", "", ".", ".thread-3"] {
        let back = ask(closed);
        assert!(back.contains("closed in dummyPlane"), "{closed}: {back}");
    }
    // Another chat of the same kit goes on.
    assert!(ask(".thread-2").starts_with("HTTP/1.1 200"));
    assert_eq!(heard.try_iter().count(), 2);
    // The engine's own calls are no chat's.
    let own = trial.proxy.for_engine("engine").unwrap().unwrap();
    let back = call(&own, "POST", "/v1/messages", &bearer(&own), "{}");
    assert!(back.starts_with("HTTP/1.1 200"), "{back}");
}

#[test]
fn a_chat_s_settings_say_where_the_pass_is_and_do_not_hold_it() {
    let dir = tempfile::tempdir().unwrap();
    let trial = trial("https://gw.example", Speaks::Both, true);
    let grant = trial.proxy.for_chats("dp-1", true).unwrap().unwrap();
    let way = ChatWay {
        grant: grant.clone(),
        theirs: Theirs {
            no_proxy: vec!["corp.example".into()],
            window: false,
        },
        program: "bridge".into(),
    };
    let mut settings = json!({});
    way.write(&mut settings, &dir.path().join("settings.json"))
        .unwrap();
    let whole = settings.to_string();
    assert!(!whole.contains(&grant.pass), "{whole}");
    assert!(whole.contains("corp.example"), "{whole}");
    let kept = std::fs::read_to_string(dir.path().join(PASS_FILE)).unwrap();
    assert_eq!(kept, grant.pass);
}

/// The levels stand for Claude Code's own words, and a model it does not know is held to a window; what the person set of
/// theirs is left.
#[test]
fn claude_code_s_words_follow_the_levels_and_the_window_is_theirs_first() {
    let trial = trial("http://127.0.0.1:9", Speaks::Both, true);
    let stored =
        json!({ "claude": { "faible": "gemini-3.8-flash", "eleve": "team/kimi-k3:free" } });
    let grant = claude(&trial).on_levels(Levels::read(Some(&stored)));
    let mut settings = json!({});
    grant.write_claude(&mut settings, &Theirs::default());
    let env = &settings["env"];
    assert_eq!(env["ANTHROPIC_DEFAULT_HAIKU_MODEL"], "gemini-3.8-flash");
    assert_eq!(env["ANTHROPIC_DEFAULT_OPUS_MODEL"], "team/kimi-k3:free");
    assert!(env["ANTHROPIC_DEFAULT_SONNET_MODEL"].is_null());
    assert_eq!(env[WINDOW_ENV], "200000");

    let mut settings = json!({});
    let theirs = Theirs {
        window: true,
        ..Theirs::default()
    };
    claude(&trial).write_claude(&mut settings, &theirs);
    assert!(settings["env"][WINDOW_ENV].is_null());
    assert!(settings["env"]["ANTHROPIC_DEFAULT_HAIKU_MODEL"].is_null());

    let way = |grant| ChatWay {
        grant,
        theirs: Theirs::default(),
        program: "bridge".into(),
    };
    let mut own = json!({});
    way(claude(&trial)).own_calls(&mut own);
    assert_eq!(own, json!({}));
    way(grant).own_calls(&mut own);
    assert_eq!(
        own["modelOverrides"][OPENCODE_MODELS[0].0],
        "gemini-3.8-flash"
    );
}

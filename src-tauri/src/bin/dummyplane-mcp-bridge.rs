//! The tool bridge of the engine: an MCP server on stdin and stdout that passes each message on to dummyPlane's own
//! MCP server (`/mcp`), saying which chat of the engine it comes from. The engine starts it inside each chat, with
//! the chat's id in `T3CODE_THREAD_ID`; dummyPlane maps that chat to its node on the canvas.
//!
//! One JSON-RPC message per line in, one per line out. A request (it has an `id` and a `method`) is answered with the
//! body dummyPlane sent back, on one line; a notification, or an answer of the client's own, is passed on and nothing
//! is written for it. A request dummyPlane does not answer gets a JSON-RPC error instead, so the chat never waits for
//! nothing. Standard library only: a program this small starts at once, once per chat.
//!
//! `--model-pass <file>`: another errand, for a chat's Claude (`apiKeyHelper`), which has no other way to be given its pass
//! for the model proxy off the command line: writes the file's text, a dot and the chat's id, and ends.
//!
//! Environment: `DUMMYPLANE_MCP_URL` (`http://127.0.0.1:<port>/mcp`), `DUMMYPLANE_MCP_KEY` (the engine key, sent as a
//! bearer token), `T3CODE_THREAD_ID` (sent as `X-dummyPlane-Chat`).

use std::io::{self, BufRead, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

/// A call dummyPlane takes longer than this over is given up: its own server gives up after 30 s.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(90);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// More than dummyPlane's own limit on a body (`mcp::MAX_BODY`) times a generous few.
const MAX_ANSWER: u64 = 64 * 1024 * 1024;

/// Where to post, and as whom.
struct Config {
    target: Result<Target, String>,
    key: String,
    chat: String,
}

#[derive(Debug, PartialEq, Eq)]
struct Target {
    host: String,
    port: u16,
    path: String,
}

#[derive(Debug, PartialEq, Eq)]
struct Response {
    status: u16,
    body: Vec<u8>,
}

fn main() {
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|errand| errand == "--model-pass") {
        let kept = args.next().map(std::fs::read_to_string);
        let Some(Ok(kept)) = kept else {
            eprintln!("dummyPlane's pass for the model proxy could not be read");
            std::process::exit(1);
        };
        let chat = std::env::var("T3CODE_THREAD_ID").unwrap_or_default();
        println!("{}", model_pass(&kept, &chat));
        return;
    }
    let config = std::sync::Arc::new(Config {
        target: std::env::var("DUMMYPLANE_MCP_URL")
            .map_err(|_| "DUMMYPLANE_MCP_URL is not set".to_string())
            .and_then(|url| parse_url(&url)),
        key: std::env::var("DUMMYPLANE_MCP_KEY").unwrap_or_default(),
        chat: std::env::var("T3CODE_THREAD_ID").unwrap_or_default(),
    });
    // Each message on a thread of its own: a slow call must not hold up the ones after it.
    let mut open = Vec::new();
    let mut stdin = io::stdin().lock();
    let mut line = Vec::new();
    loop {
        line.clear();
        match stdin.read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let message = String::from_utf8_lossy(&line).trim().to_string();
        if message.is_empty() {
            continue;
        }
        let config = std::sync::Arc::clone(&config);
        open.push(std::thread::spawn(move || {
            if let Some(answer) = answer(&config, &message) {
                write_line(&answer);
            }
        }));
    }
    for thread in open {
        let _ = thread.join();
    }
}

/// The pass as the forwarder reads it: a call that is no chat's says none.
fn model_pass(kept: &str, chat: &str) -> String {
    match chat {
        "" => kept.trim().to_string(),
        chat => format!("{}.{chat}", kept.trim()),
    }
}

/// One line on stdout, whole: the lock is held from the first byte to the flush.
fn write_line(line: &str) {
    let mut out = io::stdout().lock();
    let _ = out.write_all(line.as_bytes());
    let _ = out.write_all(b"\n");
    let _ = out.flush();
}

/// The line to write for a message, if any.
fn answer(config: &Config, message: &str) -> Option<String> {
    let id = envelope(message)
        .filter(|envelope| envelope.method)
        .and_then(|envelope| envelope.id);
    let posted = match &config.target {
        Ok(target) => post(target, &config.key, &config.chat, message),
        Err(reason) => Err(reason.clone()),
    };
    // A notification, or a response of the client's own: dummyPlane's answer, if it gave one, is not passed on.
    let id = id?;
    Some(match posted {
        Ok(response) if (200..300).contains(&response.status) => {
            let body = String::from_utf8_lossy(&response.body);
            let body = body.trim();
            if body.is_empty() {
                error_line(
                    id,
                    &format!("dummyPlane answered {} with nothing", response.status),
                )
            } else {
                // Whitespace between tokens only: a line break inside a JSON string is always escaped.
                body.replace(['\r', '\n'], " ")
            }
        }
        Ok(response) => error_line(id, &format!("HTTP {}", response.status)),
        Err(reason) => error_line(id, &reason),
    })
}

/// The JSON-RPC error for a request that got no answer. `id` is the request's own, as it was written.
fn error_line(id: &str, reason: &str) -> String {
    format!(
        r#"{{"jsonrpc":"2.0","id":{id},"error":{{"code":-32000,"message":"dummyPlane did not answer: {}"}}}}"#,
        json_escape(reason)
    )
}

fn json_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

/// What of a JSON-RPC message decides if it is answered.
#[derive(Debug, PartialEq, Eq)]
struct Envelope<'a> {
    /// The `id`, as written (a number, a string with its quotes, or null).
    id: Option<&'a str>,
    method: bool,
}

/// The top-level `id` and `method` of a JSON object; None for anything that is not one.
fn envelope(message: &str) -> Option<Envelope<'_>> {
    let bytes = message.as_bytes();
    let mut at = skip_space(bytes, 0);
    if bytes.get(at) != Some(&b'{') {
        return None;
    }
    at += 1;
    let mut found = Envelope {
        id: None,
        method: false,
    };
    loop {
        at = skip_space(bytes, at);
        match bytes.get(at)? {
            b'}' => return Some(found),
            b',' => {
                at += 1;
                continue;
            }
            b'"' => {}
            _ => return None,
        }
        let after_key = string_end(bytes, at)?;
        let key = &message[at + 1..after_key - 1];
        at = skip_space(bytes, after_key);
        if bytes.get(at) != Some(&b':') {
            return None;
        }
        at = skip_space(bytes, at + 1);
        let after_value = value_end(bytes, at)?;
        match key {
            "id" => found.id = Some(&message[at..after_value]),
            "method" => found.method = true,
            _ => {}
        }
        at = after_value;
    }
}

fn skip_space(bytes: &[u8], mut at: usize) -> usize {
    while bytes.get(at).is_some_and(u8::is_ascii_whitespace) {
        at += 1;
    }
    at
}

/// The index after the string that starts at `at` (a quote).
fn string_end(bytes: &[u8], at: usize) -> Option<usize> {
    let mut i = at + 1;
    while let Some(&byte) = bytes.get(i) {
        match byte {
            b'\\' => i += 2,
            b'"' => return Some(i + 1),
            _ => i += 1,
        }
    }
    None
}

/// The index after the JSON value that starts at `at`.
fn value_end(bytes: &[u8], at: usize) -> Option<usize> {
    match bytes.get(at)? {
        b'"' => string_end(bytes, at),
        b'{' | b'[' => {
            let mut depth = 0usize;
            let mut i = at;
            while let Some(&byte) = bytes.get(i) {
                match byte {
                    b'"' => {
                        i = string_end(bytes, i)?;
                        continue;
                    }
                    b'{' | b'[' => depth += 1,
                    b'}' | b']' => {
                        depth -= 1;
                        if depth == 0 {
                            return Some(i + 1);
                        }
                    }
                    _ => {}
                }
                i += 1;
            }
            None
        }
        _ => {
            let mut i = at;
            while bytes
                .get(i)
                .is_some_and(|b| !matches!(b, b',' | b'}' | b']') && !b.is_ascii_whitespace())
            {
                i += 1;
            }
            (i > at).then_some(i)
        }
    }
}

/// `http://host:port/path` (no TLS: dummyPlane's server is on this machine).
fn parse_url(url: &str) -> Result<Target, String> {
    let rest = url
        .strip_prefix("http://")
        .ok_or_else(|| format!("{url} is not an http:// URL"))?;
    let (authority, path) = match rest.find('/') {
        Some(at) => (&rest[..at], &rest[at..]),
        None => (rest, "/"),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) => (
            host,
            port.parse::<u16>()
                .map_err(|_| format!("{url} has no valid port"))?,
        ),
        None => (authority, 80),
    };
    if host.is_empty() {
        return Err(format!("{url} has no host"));
    }
    Ok(Target {
        host: host.to_string(),
        port,
        path: path.to_string(),
    })
}

/// A header value with no line break in it: nothing a caller sets can add a header of its own.
fn header_safe(value: &str) -> String {
    value.chars().filter(|c| !c.is_control()).collect()
}

fn build_request(target: &Target, key: &str, chat: &str, body: &str) -> Vec<u8> {
    let mut head = format!(
        "POST {} HTTP/1.1\r\nHost: {}:{}\r\nContent-Type: application/json\r\nAccept: application/json\r\n",
        target.path, target.host, target.port
    );
    if !key.is_empty() {
        head.push_str(&format!("Authorization: Bearer {}\r\n", header_safe(key)));
    }
    if !chat.is_empty() {
        head.push_str(&format!("X-dummyPlane-Chat: {}\r\n", header_safe(chat)));
    }
    head.push_str(&format!(
        "Content-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    ));
    let mut request = head.into_bytes();
    request.extend_from_slice(body.as_bytes());
    request
}

/// Posts `body` to dummyPlane and reads its answer.
fn post(target: &Target, key: &str, chat: &str, body: &str) -> Result<Response, String> {
    let address = (target.host.as_str(), target.port)
        .to_socket_addrs()
        .map_err(|err| format!("{}:{}: {err}", target.host, target.port))?
        .next()
        .ok_or_else(|| format!("{}:{}: no address", target.host, target.port))?;
    let mut stream = TcpStream::connect_timeout(&address, CONNECT_TIMEOUT)
        .map_err(|err| format!("{address}: {err}"))?;
    stream
        .set_read_timeout(Some(ANSWER_TIMEOUT))
        .and_then(|()| stream.set_write_timeout(Some(ANSWER_TIMEOUT)))
        .map_err(|err| err.to_string())?;
    stream
        .write_all(&build_request(target, key, chat, body))
        .map_err(|err| format!("{address}: {err}"))?;
    let mut raw = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut reader = (&mut stream).take(MAX_ANSWER);
    loop {
        let read = match reader.read(&mut chunk) {
            Ok(read) => read,
            Err(err) => return Err(format!("{address}: {err}")),
        };
        raw.extend_from_slice(&chunk[..read]);
        // The answer ends with its length, not only with the connection: a server that keeps it open is not waited for.
        if let Parse::Done(response) = parse_response(&raw, read == 0)? {
            return Ok(response);
        }
    }
}

enum Parse {
    Done(Response),
    /// More bytes may complete it.
    More,
}

/// An HTTP/1.1 response read so far. `closed`: the connection ended, so what came is all there is.
fn parse_response(raw: &[u8], closed: bool) -> Result<Parse, String> {
    let cut = || "the answer was cut short".to_string();
    let Some(split) = find(raw, b"\r\n\r\n") else {
        return if closed { Err(cut()) } else { Ok(Parse::More) };
    };
    let head = std::str::from_utf8(&raw[..split]).map_err(|_| "the answer's head is not text")?;
    let mut lines = head.split("\r\n");
    let status = lines
        .next()
        .and_then(|line| {
            let mut words = line.split_whitespace();
            words.next()?.starts_with("HTTP/").then_some(())?;
            words.next()?.parse::<u16>().ok()
        })
        .ok_or("the answer has no status line")?;
    let mut length = None;
    let mut chunked = false;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        match name.trim().to_ascii_lowercase().as_str() {
            "content-length" => length = value.trim().parse::<usize>().ok(),
            "transfer-encoding" => chunked |= value.to_ascii_lowercase().contains("chunked"),
            _ => {}
        }
    }
    let body = &raw[split + 4..];
    let body = if chunked {
        match decode_chunked(body)? {
            Some(body) => body,
            None if closed => return Err(cut()),
            None => return Ok(Parse::More),
        }
    } else if let Some(length) = length {
        if body.len() >= length {
            body[..length].to_vec()
        } else if closed {
            return Err(cut());
        } else {
            return Ok(Parse::More);
        }
    } else if closed {
        body.to_vec()
    } else {
        return Ok(Parse::More);
    };
    Ok(Parse::Done(Response { status, body }))
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

/// A chunked body, whole; None while its last chunk has not come.
fn decode_chunked(mut raw: &[u8]) -> Result<Option<Vec<u8>>, String> {
    let mut body = Vec::new();
    loop {
        let Some(end) = find(raw, b"\r\n") else {
            return Ok(None);
        };
        let size = std::str::from_utf8(&raw[..end])
            .ok()
            .and_then(|line| line.split(';').next())
            .and_then(|size| usize::from_str_radix(size.trim(), 16).ok())
            .ok_or("the answer's chunk has no size")?;
        raw = &raw[end + 2..];
        if size == 0 {
            // Trailers, if any, are not read.
            return Ok(Some(body));
        }
        if raw.len() < size + 2 {
            return Ok(None);
        }
        body.extend_from_slice(&raw[..size]);
        if &raw[size..size + 2] != b"\r\n" {
            return Err("the answer's chunk is not closed".into());
        }
        raw = &raw[size + 2..];
    }
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;

    use super::*;

    #[test]
    fn a_pass_says_which_chat_it_is_used_by() {
        assert_eq!(model_pass("dp-pass-1\n", "thread-1"), "dp-pass-1.thread-1");
        assert_eq!(model_pass("dp-pass-1", ""), "dp-pass-1");
    }

    fn done(raw: &[u8], closed: bool) -> Response {
        match parse_response(raw, closed) {
            Ok(Parse::Done(response)) => response,
            Ok(Parse::More) => panic!("not complete"),
            Err(err) => panic!("{err}"),
        }
    }

    fn body(response: &Response) -> &str {
        std::str::from_utf8(&response.body).unwrap()
    }

    #[test]
    fn reads_an_answer_by_its_length_without_waiting_for_the_connection_to_close() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\ncontent-length: 5\r\n\r\n{\"a\":extra";
        let response = done(raw, false);
        assert_eq!((response.status, body(&response)), (200, "{\"a\":"));
        // Not whole yet: more is waited for, and after the close it is cut short.
        let partial = b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n{\"a\"";
        assert!(matches!(parse_response(partial, false), Ok(Parse::More)));
        assert!(parse_response(partial, true).is_err());
    }

    #[test]
    fn reads_an_answer_with_no_body() {
        let response = done(b"HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n", false);
        assert_eq!((response.status, response.body.len()), (202, 0));
    }

    #[test]
    fn reads_a_chunked_answer_whole() {
        let raw = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"ab\r\n6;ext=1\r\n\":1}\r\n\r\n0\r\n\r\n";
        let response = done(raw, false);
        assert_eq!(body(&response), "{\"ab\":1}\r\n");
        // Its last chunk not come: more is waited for; closed there, it is cut short.
        let partial = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"ab\r\n";
        assert!(matches!(parse_response(partial, false), Ok(Parse::More)));
        assert!(parse_response(partial, true).is_err());
        // A size that is not a number is not an answer.
        let broken = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\nabc\r\n";
        assert!(parse_response(broken, false).is_err());
    }

    #[test]
    fn reads_an_answer_that_ends_with_the_connection() {
        let raw = b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"ok\":true}";
        assert!(matches!(parse_response(raw, false), Ok(Parse::More)));
        assert_eq!(body(&done(raw, true)), "{\"ok\":true}");
    }

    #[test]
    fn refuses_what_is_not_an_http_answer() {
        assert!(parse_response(b"SMTP ready\r\n\r\n", false).is_err());
        assert!(parse_response(b"HTTP/1.1 abc\r\n\r\n", false).is_err());
        assert!(matches!(
            parse_response(b"HTTP/1.1 200", false),
            Ok(Parse::More)
        ));
        assert!(parse_response(b"HTTP/1.1 200", true).is_err());
    }

    #[test]
    fn finds_the_id_of_a_request_and_tells_it_from_a_notification() {
        let request = r#"{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"id":99,"arguments":{"text":"a \"id\": 1, }"}}}"#;
        assert_eq!(
            envelope(request),
            Some(Envelope {
                id: Some("7"),
                method: true
            })
        );
        let named = r#"{"method":"tools/list", "id" : "abc-1" ,"jsonrpc":"2.0"}"#;
        assert_eq!(envelope(named).unwrap().id, Some("\"abc-1\""));
        // The id inside params is not the message's.
        let notification =
            r#"{"jsonrpc":"2.0","method":"notifications/initialized","params":{"id":3}}"#;
        assert_eq!(
            envelope(notification),
            Some(Envelope {
                id: None,
                method: true
            })
        );
        // A client's own response has an id and no method.
        let response = r#"{"jsonrpc":"2.0","id":4,"result":{}}"#;
        assert_eq!(
            envelope(response),
            Some(Envelope {
                id: Some("4"),
                method: false
            })
        );
        for not_an_object in ["", "[1,2]", "7", "{", r#"{"id":"#, "not json"] {
            assert_eq!(envelope(not_an_object), None, "{not_an_object}");
        }
    }

    #[test]
    fn writes_an_error_a_chat_can_read() {
        assert_eq!(
            error_line("7", r#"127.0.0.1:1: "refused"\n"#),
            r#"{"jsonrpc":"2.0","id":7,"error":{"code":-32000,"message":"dummyPlane did not answer: 127.0.0.1:1: \"refused\"\\n"}}"#
        );
        assert_eq!(json_escape("a\u{1}b\tc"), "a\\u0001b\\tc");
        assert!(error_line("\"x\"", "no").contains(r#""id":"x""#));
    }

    #[test]
    fn splits_a_url() {
        assert_eq!(
            parse_url("http://127.0.0.1:5123/mcp"),
            Ok(Target {
                host: "127.0.0.1".into(),
                port: 5123,
                path: "/mcp".into()
            })
        );
        assert_eq!(parse_url("http://localhost").unwrap().path, "/");
        assert_eq!(parse_url("http://localhost").unwrap().port, 80);
        assert!(parse_url("https://127.0.0.1:1/mcp").is_err());
        assert!(parse_url("http://:80/x").is_err());
        assert!(parse_url("http://h:notaport/x").is_err());
    }

    #[test]
    fn a_request_carries_the_key_and_the_chat_and_nothing_a_caller_could_add() {
        let target = parse_url("http://127.0.0.1:9/mcp").unwrap();
        let request = String::from_utf8(build_request(&target, "k-1", "thread-a", "{}")).unwrap();
        assert!(request.starts_with("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:9\r\n"));
        for header in [
            "Content-Type: application/json",
            "Accept: application/json",
            "Authorization: Bearer k-1",
            "X-dummyPlane-Chat: thread-a",
            "Content-Length: 2",
            "Connection: close",
        ] {
            assert!(request.contains(&format!("\r\n{header}\r\n")), "{header}");
        }
        assert!(request.ends_with("\r\n\r\n{}"));
        // No key, no chat: no header for them. A line break in a value does not start a header.
        let bare = String::from_utf8(build_request(&target, "", "", "{}")).unwrap();
        assert!(!bare.contains("Authorization") && !bare.contains("X-dummyPlane-Chat"));
        let hostile =
            String::from_utf8(build_request(&target, "k\r\nX-Evil: 1", "c", "{}")).unwrap();
        assert!(!hostile.contains("\r\nX-Evil: 1"));
    }

    /// dummyPlane's side, once: reads one request, answers with `reply`; gives back the request it read.
    fn serve_once(reply: &'static str) -> (u16, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let thread = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut raw = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let read = stream.read(&mut chunk).unwrap();
                raw.extend_from_slice(&chunk[..read]);
                let text = String::from_utf8_lossy(&raw).to_string();
                if let Some((head, body)) = text.split_once("\r\n\r\n") {
                    let length = head
                        .lines()
                        .find_map(|line| line.strip_prefix("Content-Length: "))
                        .and_then(|length| length.parse::<usize>().ok())
                        .unwrap_or(0);
                    if body.len() >= length {
                        break;
                    }
                }
                if read == 0 {
                    break;
                }
            }
            stream.write_all(reply.as_bytes()).unwrap();
            String::from_utf8(raw).unwrap()
        });
        (port, thread)
    }

    fn config(port: u16) -> Config {
        Config {
            target: parse_url(&format!("http://127.0.0.1:{port}/mcp")),
            key: "engine-key".into(),
            chat: "thread-a".into(),
        }
    }

    #[test]
    fn passes_a_request_on_and_writes_the_answer_on_one_line() {
        let (port, server) = serve_once(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 29\r\n\r\n{\"jsonrpc\":\"2.0\",\"id\":1,\n\"x\"}",
        );
        let message = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#;
        let line = answer(&config(port), message).unwrap();
        assert!(!line.contains('\n') && line.contains(r#""id":1"#), "{line}");
        let seen = server.join().unwrap();
        assert!(seen.contains("\r\nAuthorization: Bearer engine-key\r\n"));
        assert!(seen.contains("\r\nX-dummyPlane-Chat: thread-a\r\n"));
        assert!(seen.ends_with(message));
    }

    #[test]
    fn passes_a_notification_on_and_writes_nothing() {
        let (port, server) = serve_once("HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n");
        let message = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
        assert_eq!(answer(&config(port), message), None);
        assert!(server.join().unwrap().ends_with(message));
        // Nobody listens: a notification still writes nothing.
        let nobody = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let closed = nobody.local_addr().unwrap().port();
        drop(nobody);
        assert_eq!(answer(&config(closed), message), None);
    }

    #[test]
    fn a_request_nobody_answers_gets_an_error_with_its_id() {
        let nobody = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let closed = nobody.local_addr().unwrap().port();
        drop(nobody);
        let line = answer(
            &config(closed),
            r#"{"jsonrpc":"2.0","id":"r-9","method":"tools/list"}"#,
        )
        .unwrap();
        assert!(line.starts_with(r#"{"jsonrpc":"2.0","id":"r-9","error":{"code":-32000,"message":"dummyPlane did not answer: "#), "{line}");
        // A refusal says its code; an empty answer says it was empty.
        let (port, server) = serve_once("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
        let line = answer(
            &config(port),
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
        )
        .unwrap();
        server.join().unwrap();
        assert!(line.contains("did not answer: HTTP 401"), "{line}");
        let (port, server) = serve_once("HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n");
        let line = answer(
            &config(port),
            r#"{"jsonrpc":"2.0","id":3,"method":"tools/list"}"#,
        )
        .unwrap();
        server.join().unwrap();
        assert!(line.contains("answered 202 with nothing"), "{line}");
    }

    #[test]
    fn without_its_url_every_request_says_so() {
        let config = Config {
            target: Err("DUMMYPLANE_MCP_URL is not set".into()),
            key: String::new(),
            chat: String::new(),
        };
        let line = answer(&config, r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#).unwrap();
        assert!(line.contains("DUMMYPLANE_MCP_URL is not set"), "{line}");
        assert_eq!(
            answer(
                &config,
                r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#
            ),
            None
        );
    }
}

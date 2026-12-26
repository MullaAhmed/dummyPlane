//! A read-only connection to the person's own T3 Code on this PC (the user, 2026-12-22, choice A): they make a pairing
//! code there with the one scope `orchestration:read` and paste it here; dummyPlane spends it for a session that reads
//! threads and nothing more. Rules, all kept here:
//! - nothing happens until the person pastes a code themselves;
//! - only 127.0.0.1 is ever reached (a pasted address gives its port, nothing else), and only once that server says
//!   it is the install whose `environment-id` file this PC holds (`links::t3_home_environment_id`);
//! - a session with any scope beyond `orchestration:read` is dropped, never kept;
//! - the token lives in the Windows Credential Manager only: never in the database, a log, a link, or the page (the page
//!   gets a one-time WebSocket ticket, `t3_home_ticket`).
//!
//! Nothing of that install is written by dummyPlane: T3 Code itself records the session it grants, as for any device,
//! and the person revokes it in its Settings › Sharing & access.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// The one scope asked for, and the only one kept.
pub const READ_SCOPE: &str = "orchestration:read";
/// T3 Desktop's own server port when none is given.
pub const DEFAULT_PORT: u16 = 3773;
/// The name of the credential in the Windows Credential Manager.
const CREDENTIAL: &str = "dummyPlane/t3-code-read-only";
/// Larger than any answer read here.
const ANSWER_LIMIT: u64 = 256 * 1024;

/// What is kept of a connection: never shown to the page whole.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
pub struct Kept {
    pub port: u16,
    pub environment_id: String,
    pub token: String,
}

/// What the page is told of the connection.
#[derive(Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HomeState {
    pub connected: bool,
    pub port: Option<u16>,
}

/// What the person pasted: a code, or a pairing link (`http://127.0.0.1:<port>/pair#token=<code>`), read strictly.
#[derive(PartialEq, Eq, Debug)]
pub struct Pasted {
    pub code: String,
    pub port: Option<u16>,
}

fn is_code(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 512
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.~".contains(c))
}

/// Reads what the person pasted; an error in their words for anything else (another host, no code, odd characters).
pub fn read_pasted(text: &str) -> Result<Pasted, String> {
    let text = text.trim();
    if is_code(text) {
        return Ok(Pasted {
            code: text.to_string(),
            port: None,
        });
    }
    let rest = text
        .strip_prefix("http://")
        .or_else(|| text.strip_prefix("https://"))
        .ok_or("Paste the pairing code, or the pairing link T3 Code gave")?;
    let (authority, tail) = rest.split_once('/').unwrap_or((rest, ""));
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) => (
            host,
            Some(
                port.parse::<u16>()
                    .map_err(|_| "That link's port is not a number")?,
            ),
        ),
        None => (authority, None),
    };
    if !matches!(
        host.to_ascii_lowercase().as_str(),
        "127.0.0.1" | "localhost" | "[::1]"
    ) {
        return Err(
            "Only T3 Code on this PC can be connected: the link names another computer".into(),
        );
    }
    let code = tail
        .split(['#', '?', '&'])
        .find_map(|part| part.strip_prefix("token="))
        .ok_or("That link holds no pairing code")?;
    if !is_code(code) {
        return Err("That pairing code has characters no code has".into());
    }
    Ok(Pasted {
        code: code.to_string(),
        port,
    })
}

/// Whether a granted scope string (space-separated) is exactly the read scope.
pub fn read_only(scope: &str) -> bool {
    let mut scopes: Vec<&str> = scope.split_whitespace().collect();
    scopes.dedup();
    scopes == [READ_SCOPE]
}

/// An HTTP answer of the T3 server: its status and its body.
struct Answer {
    status: u16,
    body: String,
}

/// One request to the T3 server on 127.0.0.1 at `port`: never another address.
fn http(
    port: u16,
    method: &str,
    path: &str,
    token: Option<&str>,
    form: Option<&str>,
) -> Result<Answer, String> {
    let unreachable = |error: std::io::Error| {
        format!("T3 Code does not answer on port {port}: is it running? ({error})")
    };
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream =
        TcpStream::connect_timeout(&address, Duration::from_secs(2)).map_err(unreachable)?;
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .map_err(unreachable)?;
    stream
        .set_write_timeout(Some(Duration::from_secs(5)))
        .map_err(unreachable)?;
    let authorization = token.map_or(String::new(), |token| {
        format!("Authorization: Bearer {token}\r\n")
    });
    let body = form.unwrap_or("");
    let kind = if form.is_some() {
        "Content-Type: application/x-www-form-urlencoded\r\n"
    } else {
        ""
    };
    let request = format!(
        "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\n{authorization}{kind}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).map_err(unreachable)?;
    let mut raw = Vec::new();
    let cut = stream.take(ANSWER_LIMIT).read_to_end(&mut raw).err();
    let text = String::from_utf8_lossy(&raw);
    let status = text
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse().ok())
        .ok_or_else(|| cut.map_or("T3 Code gave no answer".to_string(), unreachable))?;
    let body = text
        .split_once("\r\n\r\n")
        .map_or("", |(_, body)| body)
        .to_string();
    Ok(Answer { status, body })
}

/// `application/x-www-form-urlencoded` of `pairs`.
fn form_of(pairs: &[(&str, &str)]) -> String {
    let encode = |text: &str| {
        text.bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    (b as char).to_string()
                }
                b' ' => "+".to_string(),
                _ => format!("%{b:02X}"),
            })
            .collect::<String>()
    };
    pairs
        .iter()
        .map(|(k, v)| format!("{}={}", encode(k), encode(v)))
        .collect::<Vec<_>>()
        .join("&")
}

/// The environment id the server on `port` says it is.
fn environment_on(port: u16) -> Result<String, String> {
    let answer = http(port, "GET", "/.well-known/t3/environment", None, None)?;
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Descriptor {
        environment_id: String,
    }
    let descriptor: Descriptor = serde_json::from_str(&answer.body)
        .map_err(|_| format!("The program on port {port} is not T3 Code"))?;
    Ok(descriptor.environment_id)
}

/// Checks the server on `port` is the person's own T3 Code: the install whose `environment-id` this PC holds.
fn check_install(port: u16, expected: Option<&str>) -> Result<String, String> {
    let home = crate::links::t3_home_environment_id()
        .ok_or("T3 Code is not installed for this Windows user")?;
    if let Some(expected) = expected
        && !expected.eq_ignore_ascii_case(&home)
    {
        return Err(
            "T3 Code on this PC has changed since it was connected: connect it again".into(),
        );
    }
    let found = environment_on(port)?;
    if !found.eq_ignore_ascii_case(&home) {
        return Err(format!(
            "The T3 Code on port {port} is not the one installed for this Windows user"
        ));
    }
    Ok(home)
}

/// Spends `pasted` for a read-only session (see the module). Never keeps a wider one.
pub fn connect(pasted: &Pasted) -> Result<Kept, String> {
    let port = pasted.port.unwrap_or(DEFAULT_PORT);
    let environment_id = check_install(port, None)?;
    let form = form_of(&[
        (
            "grant_type",
            "urn:ietf:params:oauth:grant-type:token-exchange",
        ),
        ("subject_token", &pasted.code),
        (
            "subject_token_type",
            "urn:t3:params:oauth:token-type:environment-bootstrap",
        ),
        (
            "requested_token_type",
            "urn:ietf:params:oauth:token-type:access_token",
        ),
        ("scope", READ_SCOPE),
        ("client_label", "dummyPlane (read only)"),
        ("client_device_type", "desktop"),
    ]);
    let answer = http(port, "POST", "/oauth/token", None, Some(&form))?;
    if answer.status != 200 {
        return Err("T3 Code refused that code: it may be used or expired. Make a new one".into());
    }
    #[derive(Deserialize)]
    struct Granted {
        access_token: String,
        scope: String,
    }
    let granted: Granted = serde_json::from_str(&answer.body)
        .map_err(|_| "T3 Code's answer could not be read".to_string())?;
    if !read_only(&granted.scope) {
        // Dropped at once: it is never kept, and the person revokes it.
        return Err("T3 Code granted more than reading, so dummyPlane did not keep it. Revoke it in T3 Code › Settings › Sharing & access, then make a read-only code".into());
    }
    Ok(Kept {
        port,
        environment_id,
        token: granted.access_token,
    })
}

/// A one-time WebSocket ticket for a kept connection, once its server is checked again; `None` when T3 Code refuses
/// the kept session. An error is everything else (it does not run, no answer): the session may still be good.
pub fn ticket(kept: &Kept) -> Result<Option<String>, String> {
    check_install(kept.port, Some(&kept.environment_id))?;
    ticket_on(kept.port, &kept.token)
}

/// The ticket T3 Code on `port` gives for `token`: `None` on 401 or 403, its answer to a revoked or expired session.
fn ticket_on(port: u16, token: &str) -> Result<Option<String>, String> {
    let answer = http(
        port,
        "POST",
        "/api/auth/websocket-ticket",
        Some(token),
        None,
    )?;
    if answer.status == 401 || answer.status == 403 {
        return Ok(None);
    }
    #[derive(Deserialize)]
    struct Ticket {
        ticket: String,
    }
    let ticket: Ticket =
        serde_json::from_str(&answer.body).map_err(|_| "T3 Code gave no ticket".to_string())?;
    Ok(Some(ticket.ticket))
}

/// The Windows Credential Manager: the one place the token is kept (see the module).
#[cfg(windows)]
mod vault {
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredFree, CredReadW, CredWriteW,
    };

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn write(name: &str, secret: &[u8]) -> Result<(), String> {
        let mut target = wide(name);
        let mut user = wide("dummyPlane");
        let credential = CREDENTIALW {
            Flags: 0,
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            Comment: null_mut(),
            LastWritten: unsafe { std::mem::zeroed() },
            CredentialBlobSize: u32::try_from(secret.len()).map_err(|_| "too long".to_string())?,
            CredentialBlob: secret.as_ptr().cast_mut(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            AttributeCount: 0,
            Attributes: null_mut(),
            TargetAlias: null_mut(),
            UserName: user.as_mut_ptr(),
        };
        // SAFETY: every pointer lives until the call returns; Windows copies what it keeps.
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err(format!(
                "Windows did not keep the connection (error {})",
                unsafe { GetLastError() }
            ));
        }
        Ok(())
    }

    pub fn read(name: &str) -> Option<Vec<u8>> {
        let target = wide(name);
        let mut found: *mut CREDENTIALW = null_mut();
        // SAFETY: `found` is freed with CredFree once its blob is copied.
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut found) } == 0
            || found.is_null()
        {
            return None;
        }
        let blob = unsafe {
            let credential = &*found;
            std::slice::from_raw_parts(
                credential.CredentialBlob,
                credential.CredentialBlobSize as usize,
            )
            .to_vec()
        };
        unsafe { CredFree(found.cast()) };
        Some(blob)
    }

    #[cfg(test)]
    pub fn delete(name: &str) -> Result<(), String> {
        use windows_sys::Win32::Foundation::ERROR_NOT_FOUND;
        use windows_sys::Win32::Security::Credentials::CredDeleteW;

        let target = wide(name);
        // SAFETY: a plain call on a string that outlives it.
        if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
            let error = unsafe { GetLastError() };
            if error != ERROR_NOT_FOUND {
                return Err(format!(
                    "Windows did not forget the connection (error {error})"
                ));
            }
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod vault {
    pub fn write(_: &str, _: &[u8]) -> Result<(), String> {
        Err("Only on Windows for now".into())
    }
    pub fn read(_: &str) -> Option<Vec<u8>> {
        None
    }
}

fn kept() -> Option<Kept> {
    serde_json::from_slice(&vault::read(CREDENTIAL)?).ok()
}

/// Connects with what the person pasted (see the module); answers the port it reaches.
#[tauri::command]
pub async fn t3_home_connect(pasted: String) -> Result<HomeState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let kept = connect(&read_pasted(&pasted)?)?;
        let secret = serde_json::to_vec(&kept).map_err(|error| error.to_string())?;
        vault::write(CREDENTIAL, &secret)?;
        log::info!(
            "connected to the person's own T3 Code, read only, on port {}",
            kept.port
        );
        Ok(HomeState {
            connected: true,
            port: Some(kept.port),
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn t3_home_state() -> HomeState {
    let kept = kept();
    HomeState {
        connected: kept.is_some(),
        port: kept.map(|kept| kept.port),
    }
}

/// The port and a one-time WebSocket ticket, for the page to read a thread with: never the token.
#[derive(Serialize)]
pub struct HomeTicket {
    pub port: u16,
    pub ticket: String,
}

/// `None` when T3 Code refuses the kept session: the page offers to connect again. Nothing is forgotten here.
#[tauri::command]
pub async fn t3_home_ticket() -> Result<Option<HomeTicket>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let kept = kept().ok_or("T3 Code is not connected")?;
        Ok(ticket(&kept)?.map(|ticket| HomeTicket {
            port: kept.port,
            ticket,
        }))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_code_or_a_pairing_link_of_this_pc_only() {
        assert_eq!(
            read_pasted("  abcDEF-123_x.y~  ").unwrap(),
            Pasted {
                code: "abcDEF-123_x.y~".into(),
                port: None
            }
        );
        assert_eq!(
            read_pasted("http://127.0.0.1:3774/pair#token=abc123").unwrap(),
            Pasted {
                code: "abc123".into(),
                port: Some(3774)
            }
        );
        assert_eq!(
            read_pasted("http://localhost/pair?token=abc").unwrap(),
            Pasted {
                code: "abc".into(),
                port: None
            }
        );
        for hostile in [
            "http://evil.com:3773/pair#token=abc",
            "http://127.0.0.1.evil.com:3773/pair#token=abc",
            "http://127.0.0.1@evil.com/pair#token=abc",
            "file:///C:/x#token=abc",
            "http://127.0.0.1:99999/pair#token=abc",
            "http://127.0.0.1:3773/pair",
            "http://127.0.0.1:3773/pair#token=a%20b",
            "abc def",
            "",
            &"a".repeat(600),
        ] {
            assert!(read_pasted(hostile).is_err(), "{hostile}");
        }
    }

    /// A server on this PC that answers one request with `status` and `body`.
    fn answering(status: &'static str, body: &'static str) -> u16 {
        let listener = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 1024]).unwrap();
            let answer = format!("HTTP/1.0 {status}\r\n\r\n{body}");
            stream.write_all(answer.as_bytes()).unwrap();
        });
        port
    }

    #[test]
    fn a_refused_session_is_told_apart_from_an_answer_with_a_ticket() {
        for status in ["401 Unauthorized", "403 Forbidden"] {
            assert_eq!(ticket_on(answering(status, "{}"), "t"), Ok(None));
        }
        let granted = answering("200 OK", r#"{"ticket":"abc"}"#);
        assert_eq!(ticket_on(granted, "t"), Ok(Some("abc".into())));
    }

    #[test]
    fn a_server_that_fails_or_is_not_there_is_no_refusal() {
        assert!(ticket_on(answering("500 Internal Server Error", ""), "t").is_err());
        let free = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = free.local_addr().unwrap().port();
        drop(free);
        assert!(ticket_on(port, "t").is_err());
    }

    #[test]
    fn keeps_only_a_read_only_grant() {
        assert!(read_only("orchestration:read"));
        assert!(read_only(" orchestration:read "));
        assert!(!read_only("orchestration:read orchestration:operate"));
        assert!(!read_only("orchestration:operate"));
        assert!(!read_only(""));
    }

    #[test]
    fn encodes_a_form() {
        assert_eq!(
            form_of(&[("a b", "c&d=é"), ("x", "y:z")]),
            "a+b=c%26d%3D%C3%A9&x=y%3Az"
        );
    }

    #[cfg(windows)]
    #[test]
    fn the_vault_keeps_and_forgets_a_secret() {
        let name = format!("dummyPlane/test-vault-{}", std::process::id());
        vault::write(&name, b"secret").unwrap();
        assert_eq!(vault::read(&name).as_deref(), Some(&b"secret"[..]));
        vault::delete(&name).unwrap();
        assert_eq!(vault::read(&name), None);
        vault::delete(&name).unwrap();
    }

    /// Against a scratch T3 home only (D:/temp/round-2/t3-links/probe): T3CODE_HOME=<scratch home>,
    /// T3_PROBE_CODE=<a pairing code of it>, T3_PROBE_PORT=<its port>. Never the person's own install.
    #[test]
    #[ignore = "needs a scratch T3 server"]
    fn connects_read_only_to_a_scratch_install_and_gets_a_ticket() {
        let code = std::env::var("T3_PROBE_CODE").unwrap();
        let port: u16 = std::env::var("T3_PROBE_PORT").unwrap().parse().unwrap();
        let kept = connect(&Pasted {
            code: code.clone(),
            port: Some(port),
        })
        .unwrap();
        assert!(!kept.token.is_empty());
        assert!(
            ticket(&kept)
                .unwrap()
                .is_some_and(|ticket| !ticket.is_empty())
        );
        assert!(
            connect(&Pasted {
                code,
                port: Some(port)
            })
            .is_err(),
            "a code is spent once"
        );
        let wrong = Kept {
            environment_id: "00000000-0000-4000-8000-000000000000".into(),
            ..kept
        };
        assert!(
            ticket(&wrong).is_err(),
            "another install's connection is refused"
        );
    }
}

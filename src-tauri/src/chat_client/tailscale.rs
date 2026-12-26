//! Web access over the person's own tailnet: `tailscale serve`, run in the foreground, gives a loopback port of this PC
//! an HTTPS address their other devices reach. In the foreground its route lives as long as the program does: it ends
//! with web access and with the app, and the person's own Serve settings are never written. Never Funnel, which is the
//! open internet; the ports used here (4680 on) are none Funnel can take.

use std::collections::HashSet;
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::process::{ProcessTree, hide_window, output_within};

/// `tailscale status` was measured at 2.6 s when an app starts it on Windows.
const STATUS_WITHIN: Duration = Duration::from_secs(5);
const SERVE_WITHIN: Duration = Duration::from_secs(20);

/// Why the tailnet does not reach this PC, as Settings says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Trouble {
    Missing,
    Stopped,
    SignedOut,
    NoHttps,
    NoRight,
    Failed,
}

/// The program: where its installer puts it, else the one on the PATH.
fn program() -> Command {
    let known = if cfg!(windows) {
        std::env::var_os("ProgramFiles")
            .map(|dir| std::path::PathBuf::from(dir).join("Tailscale/tailscale.exe"))
    } else if cfg!(target_os = "macos") {
        Some("/Applications/Tailscale.app/Contents/MacOS/Tailscale".into())
    } else {
        None
    };
    let mut command = match known.filter(|p| p.is_file()) {
        Some(path) => Command::new(path),
        None => Command::new("tailscale"),
    };
    hide_window(&mut command);
    command
}

/// The PC's name on its tailnet, once everything an HTTPS address needs is there.
pub fn name() -> Result<String, Trouble> {
    let mut command = program();
    command.args(["status", "--json"]);
    let output = output_within(&mut command, STATUS_WITHIN).map_err(|err| match err.kind() {
        std::io::ErrorKind::NotFound => Trouble::Missing,
        std::io::ErrorKind::TimedOut => Trouble::Stopped,
        _ => Trouble::Failed,
    })?;
    // Signed out, it says so in its JSON and may still end with an error.
    match serde_json::from_slice::<Value>(&output.stdout) {
        Ok(status) => read_status(&status),
        Err(_) => Err(trouble_in(&String::from_utf8_lossy(&output.stderr))),
    }
}

fn read_status(status: &Value) -> Result<String, Trouble> {
    match status["BackendState"].as_str() {
        Some("Running") => {}
        Some("NeedsLogin" | "NeedsMachineAuth") => return Err(Trouble::SignedOut),
        _ => return Err(Trouble::Stopped),
    }
    let own = &status["Self"];
    // Granted once the tailnet has HTTPS certificates on. An old version lists none: `serve` then says it.
    if own["CapMap"]
        .as_object()
        .is_some_and(|caps| !caps.contains_key("https"))
    {
        return Err(Trouble::NoHttps);
    }
    let name = own["DNSName"].as_str().unwrap_or("").trim_end_matches('.');
    // It goes into an address and into the Host the door takes.
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '.';
    if name.is_empty() || !name.chars().all(plain) {
        return Err(Trouble::NoHttps);
    }
    Ok(name.to_ascii_lowercase())
}

/// What the program says when it cannot. Its words are not logged: they can hold keys and names of machines.
fn trouble_in(words: &str) -> Trouble {
    let words = words.to_ascii_lowercase();
    let says = |any: &[&str]| any.iter().any(|w| words.contains(w));
    if says(&["not enabled", "/f/serve", "https certificates"]) {
        Trouble::NoHttps
    } else if says(&["logged out", "not logged in", "needs login", "needslogin"]) {
        Trouble::SignedOut
    } else if says(&[
        "access denied",
        "permission denied",
        "must be root",
        "not permitted",
    ]) {
        Trouble::NoRight
    } else if says(&[
        "appear to be running",
        "is stopped",
        "not running",
        "failed to connect",
        "cannot find the file",
    ]) {
        Trouble::Stopped
    } else {
        Trouble::Failed
    }
}

/// The ports `tailscale serve` has a use for already, the person's or another program's: never taken over.
fn ports_in_use() -> HashSet<u16> {
    let mut command = program();
    command.args(["serve", "status", "--json"]);
    output_within(&mut command, STATUS_WITHIN)
        .ok()
        .and_then(|output| serde_json::from_slice(&output.stdout).ok())
        .map(|status| ports_of(&status))
        .unwrap_or_default()
}

fn ports_of(status: &Value) -> HashSet<u16> {
    let own = |config: &Value| -> Vec<u16> {
        config["TCP"]
            .as_object()
            .map(|ports| ports.keys().filter_map(|p| p.parse().ok()).collect())
            .unwrap_or_default()
    };
    let mut all: HashSet<u16> = own(status).into_iter().collect();
    for more in ["Foreground", "Services"] {
        for config in status[more].as_object().into_iter().flatten() {
            all.extend(own(config.1));
        }
    }
    all
}

/// A route while it stands: ended with this.
pub struct Serving {
    child: Child,
    tree: ProcessTree,
}

impl Serving {
    pub fn ended(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Serving {
    fn drop(&mut self) {
        let _ = self.child.kill();
        self.tree.end();
        let _ = self.child.wait();
    }
}

/// The first of `ports` that `tailscale serve` has no use for.
pub fn free_port(ports: std::ops::Range<u16>) -> Option<u16> {
    let used = ports_in_use();
    ports.into_iter().find(|p| !used.contains(p))
}

/// Gives the loopback port `to` the address `https://<name>:<port>`, from this PC's tailnet alone.
pub fn serve(name: &str, port: u16, to: u16) -> Result<Serving, Trouble> {
    let mut command = program();
    command.args(serve_args(port, to));
    serve_with(command, name, SERVE_WITHIN)
}

fn serve_args(port: u16, to: u16) -> [String; 3] {
    [
        "serve".into(),
        format!("--https={port}"),
        format!("http://127.0.0.1:{to}"),
    ]
}

fn serve_with(mut command: Command, name: &str, within: Duration) -> Result<Serving, Trouble> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| match err.kind() {
            std::io::ErrorKind::NotFound => Trouble::Missing,
            _ => Trouble::Failed,
        })?;
    let (tx, lines) = channel();
    // Read to its end: a full pipe would hold the program.
    read_lines(child.stdout.take(), tx.clone());
    read_lines(child.stderr.take(), tx);
    let serving = Serving {
        tree: ProcessTree::of_child(&child),
        child,
    };
    let until = Instant::now() + within;
    let address = format!("https://{name}");
    let mut said = String::new();
    loop {
        match lines.recv_timeout(until.saturating_duration_since(Instant::now())) {
            Ok(line) => {
                if line.to_ascii_lowercase().contains(&address) {
                    return Ok(serving);
                }
                said.push_str(&line);
                said.push('\n');
                // It would wait here for the person to turn it on in a page of Tailscale's.
                if trouble_in(&said) == Trouble::NoHttps {
                    return Err(Trouble::NoHttps);
                }
            }
            // Ended, or said nothing we know.
            Err(RecvTimeoutError::Disconnected | RecvTimeoutError::Timeout) => {
                return Err(trouble_in(&said));
            }
        }
    }
}

fn read_lines(from: Option<impl Read + Send + 'static>, to: Sender<String>) {
    let Some(from) = from else { return };
    std::thread::spawn(move || {
        for line in BufReader::new(from).lines().map_while(Result::ok) {
            let _ = to.send(line);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn its_status_says_the_name_or_what_is_in_the_way() {
        let status = |state: &str, caps: Value| json!({ "BackendState": state, "Self": { "DNSName": "My-PC.tail1.ts.net.", "CapMap": caps } });
        let https = json!({ "https": null });
        assert_eq!(
            read_status(&status("Running", https.clone())),
            Ok("my-pc.tail1.ts.net".into())
        );
        // An old version lists no capabilities.
        assert!(read_status(&status("Running", Value::Null)).is_ok());
        assert_eq!(
            read_status(&status("Running", json!({ "ssh": null }))),
            Err(Trouble::NoHttps)
        );
        // Stopped, it still has the name it had.
        assert_eq!(
            read_status(&status("Stopped", https.clone())),
            Err(Trouble::Stopped)
        );
        assert_eq!(
            read_status(&status("NeedsLogin", https)),
            Err(Trouble::SignedOut)
        );
        for name in ["", "a b", "x/y", "x\r\nHost: y"] {
            let status = json!({ "BackendState": "Running", "Self": { "DNSName": name } });
            assert_eq!(read_status(&status), Err(Trouble::NoHttps), "{name}");
        }
    }

    #[test]
    fn its_words_are_told_apart() {
        for (words, trouble) in [
            (
                "Serve is not enabled on your tailnet.\nTo enable, visit:\nhttps://login.tailscale.com/f/serve?node=x",
                Trouble::NoHttps,
            ),
            ("Logged out.", Trouble::SignedOut),
            (
                "Access denied: serve config denied\nUse 'sudo tailscale serve'",
                Trouble::NoRight,
            ),
            (
                "failed to connect to local Tailscale service; is Tailscale running?",
                Trouble::Stopped,
            ),
            ("flag provided but not defined: -https", Trouble::Failed),
            ("", Trouble::Failed),
        ] {
            assert_eq!(trouble_in(words), trouble, "{words}");
        }
    }

    #[test]
    fn the_person_s_own_routes_are_left_alone() {
        let status = json!({
            "TCP": { "443": { "HTTPS": true }, "4680": { "HTTPS": true } },
            "Foreground": { "abc": { "TCP": { "4681": { "HTTPS": true } } } },
            "Services": { "svc:x": { "TCP": { "4682": {} } } }
        });
        assert_eq!(ports_of(&status), HashSet::from([443, 4680, 4681, 4682]));
        assert!(ports_of(&Value::Null).is_empty());
        // In the foreground, to loopback, and never the open internet.
        assert_eq!(
            serve_args(4683, 5001),
            ["serve", "--https=4683", "http://127.0.0.1:5001"]
        );
    }

    /// A stand-in for the program: says `words`, then stays or ends.
    fn stand_in(words: &str, stays: bool) -> Command {
        let mut command = if cfg!(windows) {
            let mut c = Command::new("powershell");
            c.args(["-NoProfile", "-Command"]);
            c.arg(format!(
                "Write-Output '{words}'; {}",
                if stays { "Start-Sleep 60" } else { "exit 1" }
            ));
            c
        } else {
            let mut c = Command::new("sh");
            c.arg("-c").arg(format!(
                "echo '{words}'; {}",
                if stays { "exec sleep 60" } else { "exit 1" }
            ));
            c
        };
        hide_window(&mut command);
        command
    }

    #[test]
    fn a_route_stands_once_its_address_is_said_and_ends_with_its_holder() {
        let limit = Duration::from_secs(30);
        let mut serving = serve_with(
            stand_in("https://pc.tail1.ts.net:4680/", true),
            "pc.tail1.ts.net",
            limit,
        )
        .ok()
        .unwrap();
        assert!(!serving.ended());
        serving.child.kill().unwrap();
        serving.child.wait().unwrap();
        assert!(serving.ended());
        let refused = serve_with(stand_in("Logged out.", false), "pc.tail1.ts.net", limit);
        assert_eq!(refused.err(), Some(Trouble::SignedOut));
        // One that waits for the person is not waited for.
        let asks = serve_with(
            stand_in("Serve is not enabled on your tailnet.", true),
            "pc.tail1.ts.net",
            limit,
        );
        assert_eq!(asks.err(), Some(Trouble::NoHttps));
    }

    /// Not a test: how Tailscale stands on this PC. Reads only, and says no name.
    #[test]
    #[ignore]
    fn here() {
        eprintln!(
            "ready: {:?}, a port free: {}",
            name().map(|_| ()),
            free_port(4680..4690).is_some()
        );
    }
}

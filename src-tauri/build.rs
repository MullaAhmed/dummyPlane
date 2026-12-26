use std::path::Path;
use std::process::Command;

fn main() {
    // Any `tauri build`, whatever its `beforeBuildCommand` (an override of it skips t3/build.mjs): never `tauri dev`,
    // `cargo check` or `cargo test`, which need no client.
    if !tauri_build::is_dev() {
        chat_client_or_stop();
    }
    tauri_build::build()
}

/// The Chat view's client (the chat engine's, t3/README.md) must go with the app: without it, the app quietly shows its old
/// Chat view. Only CI may build without one (`t3/build.mjs --optional`).
fn chat_client_or_stop() {
    println!("cargo:rerun-if-changed=chat-client/index.html");
    println!("cargo:rerun-if-env-changed=CI");
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    if !Path::new("chat-client/index.html").is_file() {
        if std::env::var_os("CI").is_none_or(|ci| ci.is_empty()) {
            stop(
                "src-tauri/chat-client has no client. Run `node t3/build.mjs` first, or build the test app with `node scripts/build-test-app.mjs`.",
            );
        }
        println!(
            "cargo:warning=built without the Chat view's client: the app shows its old Chat view"
        );
    } else {
        up_to_date_or_stop();
        names_of_their_own_or_stop();
    }
    // A debug build reads the client from the source tree; a release only from its resources (`chat_client::bundle_dir`).
    let shipped = std::env::var("TAURI_CONFIG").is_ok_and(|config| config.contains("chat-client/"));
    if std::env::var("PROFILE").is_ok_and(|profile| profile == "release") && !shipped {
        stop(
            "this release would not ship the client. Add `--config src-tauri/tauri.chat-client.conf.json` to `tauri build`.",
        );
    }
}

/// The client there was made of the sources as they are now (t3/stamp.mjs): an older one would ship without a word.
fn up_to_date_or_stop() {
    println!("cargo:rerun-if-changed=chat-client/dp-stamp.json");
    let Ok(said) = Command::new("node").arg("../t3/stamp.mjs").output() else {
        println!(
            "cargo:warning=node did not run: whether the Chat view's client is up to date was not checked"
        );
        return;
    };
    let lines = String::from_utf8_lossy(&said.stdout);
    if !said.status.success() {
        let some: Vec<&str> = lines.lines().take(5).collect();
        stop(&format!(
            "the client in src-tauri/chat-client is older than its sources ({}). Run `node t3/build.mjs` first.",
            some.join(", ")
        ));
    }
    // Any of them changed: looked at again at the next build.
    for file in lines.lines() {
        println!("cargo:rerun-if-changed=../{file}");
    }
}

/// No file of the client has the name of one of the app's with other content (t3/same-names.mjs): a paired browser takes
/// both from one address and would be given the client's for the app's. Looked at here, where both are built whichever
/// came first, and where CI cannot go on without a word.
fn names_of_their_own_or_stop() {
    println!("cargo:rerun-if-changed=../dist/index.html");
    println!("cargo:rerun-if-changed=../t3/same-names.mjs");
    let Ok(said) = Command::new("node").arg("../t3/same-names.mjs").output() else {
        println!(
            "cargo:warning=node did not run: whether the client and the app share a file name was not checked"
        );
        return;
    };
    if !said.status.success() {
        let names = String::from_utf8_lossy(&said.stdout);
        let some: Vec<&str> = names.lines().take(5).collect();
        eprintln!("{}", String::from_utf8_lossy(&said.stderr));
        eprintln!(
            "\nSTOPPED: dist and src-tauri/chat-client both have {} with other content: a paired browser would draw the app with the Chat view's. Give the client's build names of its own (t3/outputs.vite.config.ts).\n",
            some.join(", ")
        );
        std::process::exit(1);
    }
}

fn stop(why: &str) -> ! {
    eprintln!("\nSTOPPED: the app would be built without its Chat view: {why}\n");
    std::process::exit(1);
}

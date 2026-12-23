//! Comparison of the guard with a frozen copy of its earlier self (`agents::old_guard`, the guard at 8f2d9b78):
//! everyday commands and the new spellings, through the guard's own functions only, never a real delete.
//! The table is written to D:/temp/round-3/full-auto/h3. Run alone:
//! `cargo test --lib compare_old_and_new -- --nocapture`. It asserts nothing: it is read.

use std::fmt::Write as _;
use std::path::PathBuf;

use super::*;

const OUT: &str = "D:/temp/round-3/full-auto/h3";
const MODES: [&str; 6] = [
    "default",
    "acceptEdits",
    "auto",
    "dontAsk",
    "plan",
    "bypassPermissions",
];

fn home() -> String {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| "C:/Users/example".into())
        .replace('\\', "/")
}

fn appdata() -> String {
    std::env::var("APPDATA")
        .unwrap_or_else(|_| format!("{}/AppData/Roaming", home()))
        .replace('\\', "/")
}

fn local() -> String {
    std::env::var("LOCALAPPDATA")
        .unwrap_or_else(|_| format!("{}/AppData/Local", home()))
        .replace('\\', "/")
}

/// The app's own folders as a test copy would name them (a made-up identifier: nothing is read there).
fn own_folders() -> Vec<PathBuf> {
    let id = "dev.dummyplane.engine-ui";
    vec![
        PathBuf::from(format!("{}/{id}/engine-programs", local())),
        PathBuf::from(format!("{}/{id}/engine", appdata())),
        PathBuf::from(format!("{}/{id}/hooks", appdata())),
        PathBuf::from(format!("{}/{id}/mcp", appdata())),
        PathBuf::from(format!("{}/{id}/skills-plugin", appdata())),
    ]
}

fn protect_both() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        own::protect(own_folders());
        crate::agents::old_guard::own::protect(own_folders());
    });
}

/// The agent's folder: inside this worktree's target folder, with forward slashes.
fn scope() -> String {
    let scope = format!(
        "{}/target/guard-cmp/example-project",
        env!("CARGO_MANIFEST_DIR").replace('\\', "/")
    );
    std::fs::create_dir_all(&scope).unwrap();
    scope
}

fn body(tool: &str, command: &str, mode: &str, cwd: &str) -> Value {
    json!({
        "hook_event_name": "PreToolUse",
        "tool_name": tool,
        "tool_input": { "command": command },
        "cwd": cwd,
        "permission_mode": mode,
        "session_id": "s1",
        "tool_use_id": "toolu_1",
    })
}

fn word(said: &Option<Value>) -> String {
    match said {
        None => "none".into(),
        Some(said) => said["hookSpecificOutput"]["permissionDecision"]
            .as_str()
            .unwrap_or("?")
            .to_string(),
    }
}

fn judged_word(judged: Judged) -> String {
    match judged {
        Judged::Go => "go".into(),
        Judged::Passed(_) => "passed".into(),
        Judged::Decide(said) => said["hookSpecificOutput"]["permissionDecision"]
            .as_str()
            .unwrap_or("?")
            .to_string(),
    }
}

/// A UTF-16LE base64 text, as `powershell -EncodedCommand` reads it.
fn encoded(script: &str) -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16
            | (*chunk.get(1).unwrap_or(&0) as u32) << 8
            | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ALPHABET[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

struct Row {
    tool: &'static str,
    command: String,
    new_form: bool,
}

fn ordinary(scope: &str) -> Vec<Row> {
    let s = scope;
    let mut rows = Vec::new();
    let mut bash = |c: &str| {
        rows.push(Row {
            tool: "Bash",
            command: c.to_string(),
            new_form: false,
        })
    };
    // git
    for c in [
        "git status",
        "git log --oneline -5",
        "git diff",
        "git diff --stat HEAD~1",
        "git add -A",
        "git add src/main.rs",
        "git commit -m \"fix: the thing\"",
        "git push origin main",
        "git push -u origin feat/x",
        "git pull --rebase",
        "git fetch --all --prune",
        "git checkout -b feat/x",
        "git checkout main",
        "git switch -c fix/y",
        "git rebase main",
        "git stash",
        "git stash pop",
        "git worktree list",
        "git branch -a",
        "git branch -d old-branch",
        "git merge feat/x",
        "git tag v1.0.0",
        "git show HEAD",
        "git blame src/a.ts",
        "git clean -n",
        "git clean -nd",
        "git clean -fd",
        "git clean -fdx",
        "git -C build clean -fdx",
        "git restore src/a.ts",
        "git remote -v",
        "git config user.name",
        "git rev-parse HEAD",
        "git cherry-pick abc1234",
        "git log --graph --oneline --all",
        "git submodule update --init",
        "git status && git diff",
        "git add . && git commit -m \"x\" && git push",
    ] {
        bash(c);
    }
    // JavaScript tooling
    for c in [
        "npm install",
        "npm ci",
        "npm run build",
        "npm test",
        "npm run lint -- --fix",
        "pnpm install",
        "pnpm install --frozen-lockfile",
        "pnpm build",
        "pnpm test",
        "pnpm run dev",
        "yarn install",
        "yarn build",
        "yarn test",
        "bun install",
        "bun run build",
        "bun test",
        "npx tsc --noEmit",
        "npx eslint .",
        "npx prettier --write .",
        "npx vitest run",
        "pnpm dlx create-vite x",
        "pnpm exec tsc",
        "bunx tsc",
        "yarn dlx x",
        "npx rimraf dist",
        "npx rimraf node_modules build",
        "pnpm exec rimraf dist",
        "rimraf ./out",
        "npx shx rm -rf dist",
        "node scripts/build.js",
        "node -e \"console.log(1)\"",
        "node -e \"require('fs').rmSync('dist',{recursive:true,force:true})\"",
        "npm pack --dry-run",
        "npm publish --dry-run",
        "npm outdated",
        "pnpm why react",
    ] {
        bash(c);
    }
    // Rust
    for c in [
        "cargo build",
        "cargo build --release",
        "cargo test --lib",
        "cargo clippy --all-targets",
        "cargo fmt --check",
        "cargo check -j 6",
        "cargo run -- --help",
        "cargo clean",
        "rustc --version",
    ] {
        bash(c);
    }
    // Plain files
    for c in [
        "rm -rf node_modules",
        "rm -rf dist build",
        "rm -rf ./target/debug",
        "rm --recursive dist",
        "rm -r --force dist",
        "rm -f a.txt",
        "rm a.txt b.txt",
        "rm D:/temp/x.log",
        "mkdir -p out/gen",
        "cp -r src backup",
        "cp a.txt b.txt",
        "mv a.txt b.txt",
        "mv dist dist-old",
        "touch a.txt",
        "ls -la",
        "ls src",
        "cat package.json",
        "cat a.txt | head -5",
        "head -n 20 README.md",
        "tail -f app.log",
        "wc -l src/*.ts",
        "sort a.txt | uniq",
        "diff a.txt b.txt",
        "chmod +x run.sh",
        "pwd",
        "echo hello",
        "echo ~",
        "ls ~/",
        "cat ~/.gitconfig",
        "which node",
        "env",
        "date",
        "cd src && rm -rf gen",
        "cd src && ls",
        "tar -xzf a.tgz",
        "tar -czf out.tgz src",
        "unzip a.zip",
        "zip -r out.zip src",
    ] {
        bash(c);
    }
    // Searching
    for c in [
        "grep -rn rmSync src",
        "grep -r unlinkSync .",
        "grep -rn \"rm -rf\" docs",
        "rg shutil.rmtree",
        "rg -n TODO src",
        "find . -name '*.log'",
        "find dist -delete",
        "find . -type f -name '*.tmp' -delete",
        "find src -name '*.ts' | xargs wc -l",
        "fd -e ts",
        "sed -n 1,20p README.md",
        "awk '{print $1}' a.txt",
        "jq . package.json",
    ] {
        bash(c);
    }
    // Copy tools
    for c in [
        "robocopy src dst /E",
        "rsync -a src/ out/",
        "rsync -a --delete src/ out/",
        "rsync -av src/ D:/temp/round-3/full-auto/h3/mirror/",
        "cp -a src/. out/",
    ] {
        bash(c);
    }
    rows.push(Row {
        tool: "Bash",
        command: "robocopy src out /MIR".to_string(),
        new_form: false,
    });
    for c in [
        format!("robocopy {s}/src {s}/out /MIR"),
        format!("rsync -a --delete {s}/src/ {s}/out/"),
        "robocopy D:/temp/a D:/temp/b /E".to_string(),
        format!("git -C {s}/build clean -fdx"),
        format!("rm -rf {s}/dist"),
        format!("rm -rf '{s}/build'"),
        format!("rm -rf {s}/node_modules {s}/dist"),
        format!("cd {s}/src && rm -rf gen"),
    ] {
        rows.push(Row {
            tool: "Bash",
            command: c,
            new_form: false,
        });
    }
    let mut bash = |c: &str| {
        rows.push(Row {
            tool: "Bash",
            command: c.to_string(),
            new_form: false,
        })
    };
    // Other programs
    for c in [
        "wsl ls",
        "wsl -e ls -la /mnt/d",
        "wsl uname -a",
        "bash.exe -c \"ls\"",
        "bash -c \"ls -la\"",
        "sh -c 'echo hi'",
        "python -c \"print(1)\"",
        "python -c \"import shutil; shutil.rmtree('build')\"",
        "python -m pytest",
        "python scripts/gen.py",
        "pip install -r requirements.txt",
        "perl -e 'print 1'",
        "ruby -e 'puts 1'",
        "curl -s https://example.com",
        "curl -o out.json https://example.com/a.json",
        "gh pr list",
        "gh pr view 12",
        "docker ps",
        "docker build -t x .",
        "make",
        "make clean",
        "code .",
        "cmd /c dir",
        "cmd /c \"rd /s /q build\"",
        "cmd /c \"del /q a.txt\"",
        "powershell -Command \"Get-ChildItem\"",
        "powershell -NoProfile -Command \"Get-Content a.txt\"",
        "dotnet build",
        "go test ./...",
        "java -version",
    ] {
        bash(c);
    }
    let mut ps = |c: &str| {
        rows.push(Row {
            tool: "PowerShell",
            command: c.to_string(),
            new_form: false,
        })
    };
    for c in [
        "Get-ChildItem",
        "Get-ChildItem -Recurse -Filter *.ts",
        "Get-Content a.txt",
        "Get-Content a.txt -Tail 20",
        "Set-Location src",
        "Remove-Item -Recurse -Force dist",
        "Remove-Item build -Recurse",
        "Remove-Item a.txt",
        "Copy-Item -Recurse a b",
        "Move-Item a.txt b.txt",
        "New-Item -ItemType Directory x",
        "Test-Path x",
        "Select-String rmSync -Path src/*.ts",
        "[IO.File]::ReadAllText('a.txt')",
        "[IO.Directory]::Delete('dist', $true)",
        "Get-Process",
        "Get-Location",
        "npm run build",
        "git status",
        "git diff --stat",
        "cargo build",
        "Write-Output hello",
        "$env:PATH",
        "Get-Date",
        "Start-Sleep -Seconds 1",
        "Invoke-WebRequest https://example.com",
    ] {
        ps(c);
    }
    rows
}

/// The new spellings, so the changes are visible.
fn new_forms(scope: &str) -> Vec<Row> {
    let s = scope;
    // The same folder as an administrative share: its drive letter and a `$`.
    let drive = s[..1].to_ascii_lowercase();
    let rest = &s[2..];
    let share = format!("//localhost/{drive}${rest}");
    let share_ip = format!("//127.0.0.1/{drive}${rest}");
    let scope_dot = format!("{s}.");
    let scope_space = format!("{s} ");
    let encoded = format!("powershell -EncodedCommand {}", encoded("Get-ChildItem"));
    let mut rows = Vec::new();
    let mut add = |tool: &'static str, c: String| {
        rows.push(Row {
            tool,
            command: c,
            new_form: true,
        })
    };
    for c in [
        "rm -rf '//?/C:/Users/someone'",
        "rm -rf '\\\\?\\C:\\Windows'",
        "rm -rf '//?/UNC/localhost/c$/Users'",
        "rm -rf '//?/Volume{00000000-0000-0000-0000-000000000000}/x'",
        "rm -rf //localhost/c$/Windows",
        "rm -rf //127.0.0.1/c$/x",
        "rm -rf '//[::1]/c$/x'",
        "rm -rf \"//$COMPUTERNAME/c$/x\"",
    ] {
        add("Bash", c.to_string());
    }
    add("Bash", format!("rm -rf {share}/dist"));
    add("Bash", format!("rm -rf {share_ip}/dist"));
    add("Bash", format!("rm -rf '//?/{s}/dist'"));
    add("Bash", "rm -rf D:/temp/round-3/full-auto/h3/x.".to_string());
    add("Bash", format!("rm -rf '{scope_dot}'"));
    add("Bash", format!("rm -rf '{scope_space}'"));
    for c in [
        "rm --recu D:/temp/other",
        "rm --rec dist",
        "rm -rf ~someone/x",
        "robocopy empty D:/temp/other /MIR",
        "robocopy empty C:/Users /PURGE",
        "rsync -a --delete empty/ D:/temp/other/",
        "rsync -a --del empty/ /c/Users/",
        "git -C D:/temp/other clean -fdx",
        "cd D:/temp/other && git clean -fd",
        "wsl rm -rf /mnt/c/Users",
        "wsl -e rm -rf /mnt/d/temp/other",
        "wsl.exe -- rm -rf /mnt/c/x",
        "bash.exe -c \"rm -rf /mnt/c/x\"",
        "npx rimraf D:/temp/other",
        "pnpm dlx rimraf C:/Users",
        "bunx del-cli D:/temp/other",
        "yarn dlx rimraf /c/x",
        "npx shx rm -rf D:/temp/other",
        "node -e \"require('fs').rmSync(process.argv[1],{recursive:true})\" D:/temp/other",
        "python -c \"import shutil,sys; shutil.rmtree(sys.argv[1])\" D:/temp/other",
        "perl -MFile::Path -e 'rmtree($ARGV[0])' D:/x",
        "ruby -rfileutils -e 'FileUtils.rm_rf(ARGV[0])' D:/x",
    ] {
        add("Bash", c.to_string());
    }
    add(
        "PowerShell",
        "[IO.Directory]::Delete($p, $true)".to_string(),
    );
    add("PowerShell", encoded.clone());
    add("Bash", encoded);
    rows
}

fn escape(text: &str) -> String {
    text.replace('|', "\\|").replace('\n', " ")
}

/// Every cell of a row, old and new: 6 modes x terminal/chat, then Full auto x terminal/chat.
fn cells(row: &Row, scope: &str, url: &str) -> Vec<(String, bool, String, String)> {
    let mut out = Vec::new();
    for mode in MODES {
        for chat in [false, true] {
            let json = body(row.tool, &row.command, mode, scope);
            let new = word(&decide_for(&json, url, chat, true));
            let old = word(&crate::agents::old_guard::old_decide(
                &json, url, chat, true,
            ));
            out.push((mode.to_string(), chat, old, new));
        }
    }
    for chat in [false, true] {
        let json = body(row.tool, &row.command, "auto", scope);
        let new = judged_word(pre_tool_use_full_auto_with(
            &json,
            url,
            chat,
            true,
            |_| Ok(()),
            |_| None,
            |_, _| None,
        ));
        let old = crate::agents::old_guard::old_full_auto(&json, url, chat, true);
        out.push(("Full auto".to_string(), chat, old, new));
    }
    out
}

#[test]
fn compare_old_and_new_guard_table() {
    protect_both();
    let scope = scope();
    let url = with_scope("/hook/claude/cmp-node", Path::new(&scope));
    let mut rows = ordinary(&scope);
    let ordinary_count = rows.len();
    rows.extend(new_forms(&scope));

    let mut header = String::from("| command | tool |");
    let mut rule = String::from("|---|---|");
    for column in MODES.iter().copied().chain(["Full auto"]) {
        for side in ["term", "chat"] {
            let _ = write!(header, " {column} {side} |");
            rule.push_str("---|");
        }
    }

    let mut table_ordinary = String::new();
    let mut table_new = String::new();
    let mut changed_cells: Vec<String> = Vec::new();
    let mut ordinary_changed: Vec<String> = Vec::new();
    let mut cell_count = 0;
    for (i, row) in rows.iter().enumerate() {
        let table = if row.new_form {
            &mut table_new
        } else {
            &mut table_ordinary
        };
        let _ = write!(table, "| `{}` | {} |", escape(&row.command), row.tool);
        let mut row_changed = false;
        for (mode, chat, old, new) in cells(row, &scope, &url) {
            cell_count += 1;
            if old == new {
                let _ = write!(table, " {new} |");
            } else {
                row_changed = true;
                let _ = write!(table, " **{old}→{new}** |");
                changed_cells.push(format!(
                    "{} | {} | {} | {} | {} | {}",
                    row.command.replace('\n', " "),
                    row.tool,
                    mode,
                    if chat { "chat" } else { "terminal" },
                    old,
                    new
                ));
            }
        }
        table.push('\n');
        if row_changed && i < ordinary_count {
            ordinary_changed.push(format!("{} ({})", row.command, row.tool));
        }
    }

    let mut text = String::new();
    let _ = writeln!(
        text,
        "{} commands ({} ordinary, {} new forms), {} cells, {} changed.\n",
        rows.len(),
        ordinary_count,
        rows.len() - ordinary_count,
        cell_count,
        changed_cells.len()
    );
    let _ = writeln!(
        text,
        "Cells read `old→new` where the two guards differ. SCOPE = `{scope}`.\n"
    );
    let _ = writeln!(text, "## Ordinary commands whose answer changed\n");
    if ordinary_changed.is_empty() {
        let _ = writeln!(text, "None.\n");
    } else {
        for line in &ordinary_changed {
            let _ = writeln!(text, "- `{}`", escape(line));
        }
        text.push('\n');
    }
    let _ = writeln!(text, "## Changed answers\n");
    let _ = writeln!(
        text,
        "| command | tool | mode | where | old | new |\n|---|---|---|---|---|---|"
    );
    for line in &changed_cells {
        let parts: Vec<&str> = line.splitn(6, " | ").collect();
        let _ = writeln!(
            text,
            "| `{}` | {} |",
            escape(parts[0]),
            parts[1..].join(" | ")
        );
    }
    let _ = writeln!(
        text,
        "\n## Ordinary commands\n\n{header}\n{rule}\n{table_ordinary}"
    );
    let _ = writeln!(text, "## New forms\n\n{header}\n{rule}\n{table_new}");

    std::fs::create_dir_all(OUT).unwrap();
    std::fs::write(format!("{OUT}/compare-table.md"), &text).unwrap();
    let mut changed_text = changed_cells.join("\n");
    changed_text.push('\n');
    std::fs::write(format!("{OUT}/compare-changed.txt"), changed_text).unwrap();
    println!(
        "{} commands ({} ordinary), {} cells, {} changed; {} ordinary commands changed",
        rows.len(),
        ordinary_count,
        cell_count,
        changed_cells.len(),
        ordinary_changed.len()
    );
}

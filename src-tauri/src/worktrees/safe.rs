//! What a mission's clean-up and the person's own removal of a worktree share: reading a worktree, telling what a
//! removal would lose, keeping it aside, and taking the folder away. Nothing here decides to remove.

use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;

/// The file in a worktree's git record that says which copy of dummyPlane made it, or held its maker's card.
pub(crate) const MADE_IN: &str = "dummyplane-made-in";
/// This copy of the app, by its data folder: another copy has its own.
static THIS_APP: OnceLock<String> = OnceLock::new();

/// Names this copy, once, at its start.
pub(crate) fn we_are(home: String) {
    let _ = THIS_APP.set(home);
}

/// The git record of the worktree at `path`: what only git and dummyPlane write.
pub(crate) fn record(path: &Path) -> Option<PathBuf> {
    git(path, &["rev-parse", "--absolute-git-dir"])
        .ok()
        .map(|record| native(&record))
}

/// Writes in `record` that the worktree is this copy's. Never a failure: without it the worktree is only kept.
pub(crate) fn mark_ours(record: &Path) {
    if let Some(home) = THIS_APP.get()
        && let Err(err) = std::fs::write(record.join(MADE_IN), home)
    {
        log::warn!("{} is not marked as this app's: {err}", record.display());
    }
}

pub(crate) fn made_here(record: &Path) -> bool {
    THIS_APP.get().is_some_and(|home| {
        std::fs::read_to_string(record.join(MADE_IN)).is_ok_and(|held| held == *home)
    })
}

pub(crate) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    // A merge reads the worktrees' status and runs merge drivers: never a program the repository names (`git::command`).
    let output = crate::git::command(dir, crate::git::Asked::Unasked)?
        .args(args)
        .output()
        .map_err(|err| format!("git not found: {err}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        Err(crate::git::said(&output.stderr))
    }
}

/// `git`, its answer as git wrote it: a status's first entry starts with a space that a trim would take.
pub(crate) fn git_raw(dir: &Path, args: &[&str]) -> Result<String, String> {
    let output = crate::git::command(dir, crate::git::Asked::Unasked)?
        .args(args)
        .output()
        .map_err(|err| format!("git not found: {err}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(crate::git::said(&output.stderr))
    }
}

/// How many worktrees are read at once: each read is a git process that scans a worktree, so more than a few only
/// crowd the disk (on Windows, the status of a worktree with its dependencies takes about a second).
pub(crate) const READ_WORKERS: usize = 6;

/// `work` on each of `items`, up to `READ_WORKERS` at a time, the answers in the order of the items. Only for work on
/// worktrees that do not depend on each other: reads, and a cleanup's work on each worktree, which writes only in its
/// own and on its own branch. What writes in the mission's worktree goes one at a time.
pub(crate) fn in_parallel<T: Sync, R: Send>(items: &[T], work: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let slots: Vec<Mutex<Option<R>>> = items.iter().map(|_| Mutex::new(None)).collect();
    let judge = crate::git::judged::current();
    std::thread::scope(|scope| {
        for _ in 0..READ_WORKERS.min(items.len()) {
            scope.spawn(|| {
                loop {
                    let at = next.fetch_add(1, Ordering::Relaxed);
                    let Some(item) = items.get(at) else { break };
                    let answer = crate::git::judged::under(judge.clone(), || work(item));
                    *slots[at]
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(answer);
                }
            });
        }
    });
    slots
        .into_iter()
        .map(|slot| {
            slot.into_inner()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .expect("a worker took every item")
        })
        .collect()
}

/// The repository's root, and the folder its new worktrees go in (`home::home`). One that is there already may stand in
/// another (`home::homes`).
pub(crate) fn locate(project: &Path) -> Result<(PathBuf, PathBuf), String> {
    // The folder is named: a workspace may work in another one than the project's.
    let root = git(project, &["rev-parse", "--show-toplevel"])
        .map_err(|_| format!("The folder {} is not a git repository.", project.display()))?;
    let root = native(&root);
    let dir = super::home::home(&root);
    Ok((root, dir))
}

/// A path git names: it answers with forward slashes, even on Windows.
pub(crate) fn native(path: &str) -> PathBuf {
    PathBuf::from(if cfg!(windows) {
        path.replace('/', "\\")
    } else {
        path.to_string()
    })
}

/// The branch checked out in `dir`, None on a detached HEAD.
pub(crate) fn current_branch(dir: &Path) -> Option<String> {
    git(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .ok()
        .filter(|branch| !branch.is_empty())
}

/// The system's own litter, whatever the case: no one keeps work in it.
const LITTER: [&str; 3] = [".ds_store", "thumbs.db", "desktop.ini"];

/// Whether an ignored file at `entry` (a path git printed) is the system's litter (`LITTER`). Nothing else goes by its
/// name alone: a folder goes only once the tool that made it is proven (`proven_build`).
pub(crate) fn litter(entry: &str) -> bool {
    let lower = entry.trim_end_matches('/').to_ascii_lowercase();
    LITTER.contains(&lower.rsplit('/').next().unwrap_or_default())
}

/// A folder a tool is proven to have made, and to make again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Built {
    /// Cargo's `target`: a `Cargo.toml` beside it, cargo's own `CACHEDIR.TAG` or `.rustc_info.json` in it.
    Cargo,
    /// `node_modules`, a real folder: a `package.json` beside it and a lockfile beside it or in a folder above, inside
    /// the worktree.
    Node,
    /// `__pycache__` holding only `.pyc` files.
    PyCache,
    /// `.next`, with Next's own `BUILD_ID`, `trace` or `build-manifest.json` in it.
    Next,
    /// `.venv` or `venv`, with the `pyvenv.cfg` Python writes.
    Venv,
    /// `.pytest_cache`, `.mypy_cache`, `.ruff_cache`, each with the `CACHEDIR.TAG` its tool writes.
    ToolCache,
}

/// The lockfiles of the package managers that write `node_modules`.
const LOCKFILES: [&str; 6] = [
    "package-lock.json",
    "npm-shrinkwrap.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
];

/// The signature every `CACHEDIR.TAG` starts with (bford.info/cachedir).
const CACHEDIR_SIGNATURE: &str = "Signature: 8a477f597d28d172789f06886806bc55";

fn tagged(folder: &Path, tool: Option<&str>) -> bool {
    std::fs::read_to_string(folder.join("CACHEDIR.TAG")).is_ok_and(|text| {
        text.starts_with(CACHEDIR_SIGNATURE)
            && tool.is_none_or(|tool| text.to_ascii_lowercase().contains(tool))
    })
}

/// Whether `path` is a folder itself, no link (a symbolic link, a junction) to one.
pub(crate) fn is_real_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path)
        .is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink())
}

/// Which tool is proven to have made the ignored folder `rel` of the worktree at `worktree` (from its root, with
/// forward slashes, a trailing `/` or not). None: nothing proves it, and it is kept like any file of the person's.
pub(crate) fn proven_build(worktree: &Path, rel: &str) -> Option<Built> {
    let rel = rel.trim_end_matches('/');
    let folder = worktree.join(native(rel));
    if !is_real_dir(&folder) {
        return None;
    }
    let parent = folder.parent()?;
    let name = rel.rsplit('/').next().unwrap_or(rel);
    let beside = |file: &str| parent.join(file).is_file();
    match name {
        "target"
            if beside("Cargo.toml")
                && (tagged(&folder, Some("cargo"))
                    || folder.join(".rustc_info.json").is_file()) =>
        {
            Some(Built::Cargo)
        }
        "node_modules" if beside("package.json") => {
            let mut at = Some(parent);
            while let Some(dir) = at {
                if LOCKFILES.iter().any(|lock| dir.join(lock).is_file()) {
                    return Some(Built::Node);
                }
                if same_folder(&dir.to_string_lossy(), worktree) {
                    break;
                }
                at = dir.parent();
            }
            None
        }
        "__pycache__" => {
            let entries = std::fs::read_dir(&folder).ok()?;
            let mut any = false;
            for entry in entries {
                let entry = entry.ok()?;
                let file = entry.file_type().ok()?.is_file();
                let pyc = entry
                    .file_name()
                    .to_string_lossy()
                    .to_ascii_lowercase()
                    .ends_with(".pyc");
                if !file || !pyc {
                    return None;
                }
                any = true;
            }
            any.then_some(Built::PyCache)
        }
        // Next's own marks, in the folder: a config beside it proves nothing of what is inside.
        ".next"
            if folder.join("BUILD_ID").is_file()
                || folder.join("trace").is_file()
                || folder.join("build-manifest.json").is_file() =>
        {
            Some(Built::Next)
        }
        ".venv" | "venv" if folder.join("pyvenv.cfg").is_file() => Some(Built::Venv),
        ".pytest_cache" | ".mypy_cache" | ".ruff_cache" if tagged(&folder, None) => {
            Some(Built::ToolCache)
        }
        _ => None,
    }
}

/// Whether `name`, at the top of the proven folder `folder` of kind `built`, is the tool's own: anything else there is
/// foreign, and kept. One read of the folder, never a walk: what lies deeper in the tool's own folders is the tool's
/// (a file put by hand in `target/debug`, or a package patched by hand in `node_modules`, goes: the tool writes all of
/// it again, from `Cargo.lock` or the lockfile, and walking tens of thousands of files would hold every list up).
fn tool_entry(folder: &Path, built: Built, name: &str) -> bool {
    let path = folder.join(name);
    let dir = is_real_dir(&path);
    match built {
        Built::Cargo => {
            const OWN: [&str; 11] = [
                "CACHEDIR.TAG",
                ".rustc_info.json",
                "debug",
                "release",
                "doc",
                "package",
                "tmp",
                "build",
                ".package-cache",
                "flycheck0",
                "rust-analyzer",
            ];
            // A custom profile, or another target's folder with its profiles.
            OWN.contains(&name)
                || (dir
                    && (path.join(".fingerprint").is_dir()
                        || path.join("debug").join(".fingerprint").is_dir()
                        || path.join("release").join(".fingerprint").is_dir()))
        }
        Built::Node => {
            const OWN: [&str; 6] = [
                ".bin",
                ".pnpm",
                ".cache",
                ".modules.yaml",
                ".package-lock.json",
                ".yarn-state.yml",
            ];
            // A package (its package.json), or a scope's folder.
            OWN.contains(&name)
                || (dir && (name.starts_with('@') || path.join("package.json").is_file()))
        }
        Built::Next => {
            const OWN: [&str; 8] = [
                "cache",
                "server",
                "static",
                "types",
                "standalone",
                "trace",
                "BUILD_ID",
                "package.json",
            ];
            OWN.contains(&name) || name.ends_with("-manifest.json")
        }
        Built::Venv => {
            const OWN: [&str; 9] = [
                "Lib",
                "Scripts",
                "Include",
                "bin",
                "lib",
                "lib64",
                "share",
                "pyvenv.cfg",
                ".gitignore",
            ];
            OWN.contains(&name)
        }
        // A cache its tool tagged, or bytecode alone: the tool owns what it holds.
        Built::ToolCache | Built::PyCache => true,
    }
}

/// What a name says is a secret or a setting of the person's: kept wherever it lies (`env_file`, keys, tokens).
pub(crate) fn precious(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    env_file(&lower)
        || [".pem", ".key", ".p12", ".pfx", ".keystore", ".jks"]
            .iter()
            .any(|end| lower.ends_with(end))
        || matches!(
            lower.as_str(),
            ".npmrc" | ".netrc" | ".pypirc" | "credentials.json"
        )
}

/// What of the proven folder `rel` (of kind `built`) must be kept all the same, from the worktree's root: each entry at
/// its top that is not the tool's own (`tool_entry`), each one there a name says is a secret (`precious`), and each link
/// there (never followed). One read of the folder: None when it cannot be read, and then it is not taken as proven.
pub(crate) fn kept_within(worktree: &Path, rel: &str, built: Built) -> Option<Vec<String>> {
    let rel = rel.trim_end_matches('/');
    let folder = worktree.join(native(rel));
    // pnpm's packages at the top of node_modules (and in its scope folders) are links into its own `.pnpm`.
    let store = folder.join(".pnpm");
    let pnpm = built == Built::Node && is_real_dir(&store);
    let tools_link = |link: &Path| pnpm && into_store(link, &store);
    let mut kept = Vec::new();
    for entry in std::fs::read_dir(&folder).ok()? {
        let entry = entry.ok()?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let kind = entry.file_type().ok()?;
        if kind.is_symlink() {
            if precious(&name) || !tools_link(&entry.path()) {
                kept.push(format!("{rel}/{name}"));
            }
            continue;
        }
        if !tool_entry(&folder, built, &name) || precious(&name) {
            let end = if kind.is_dir() { "/" } else { "" };
            kept.push(format!("{rel}/{name}{end}"));
            continue;
        }
        if pnpm && kind.is_dir() && name.starts_with('@') {
            // A scope folder: each link in it is judged the same way.
            for inner in std::fs::read_dir(entry.path()).ok()? {
                let inner = inner.ok()?;
                if inner.file_type().ok()?.is_symlink() && !tools_link(&inner.path()) {
                    kept.push(format!(
                        "{rel}/{name}/{}",
                        inner.file_name().to_string_lossy()
                    ));
                }
            }
        }
    }
    kept.sort();
    Some(kept)
}

/// Whether the link at `link` is pnpm's own: its target, read from the link itself (never followed), lies inside
/// `store`, the same node_modules' `.pnpm`. A link that cannot be read, or leads anywhere else (a workspace package, a
/// link made by hand), is not. Removing node_modules then deletes the link, never what it points at.
fn into_store(link: &Path, store: &Path) -> bool {
    super::links::link_target(link).is_some_and(|to| {
        let to = to.to_string_lossy();
        inside(&to, store) && !same_folder(&to, store)
    })
}

/// The ignored folder `rel` as proven made by a tool, with what in it must be kept all the same; none when it is not.
pub(crate) fn rebuild_proof(worktree: &Path, rel: &str) -> Option<(Built, Vec<String>)> {
    let built = proven_build(worktree, rel)?;
    kept_within(worktree, rel, built).map(|kept| (built, kept))
}

/// Whether two files hold the same bytes.
pub(crate) fn same_bytes(a: &Path, b: &Path) -> bool {
    let (Ok(meta_a), Ok(meta_b)) = (std::fs::metadata(a), std::fs::metadata(b)) else {
        return false;
    };
    if !meta_a.is_file() || !meta_b.is_file() || meta_a.len() != meta_b.len() {
        return false;
    }
    let (Ok(file_a), Ok(file_b)) = (File::open(a), File::open(b)) else {
        return false;
    };
    let (mut a, mut b) = (BufReader::new(file_a), BufReader::new(file_b));
    let (mut left, mut right) = ([0u8; 64 * 1024], [0u8; 64 * 1024]);
    // Read to the end of each buffer, or of its file: a read may stop short.
    fn fill(from: &mut impl Read, into: &mut [u8]) -> Option<usize> {
        let mut filled = 0;
        while filled < into.len() {
            match from.read(&mut into[filled..]) {
                Ok(0) => break,
                Ok(n) => filled += n,
                Err(_) => return None,
            }
        }
        Some(filled)
    }
    loop {
        let (Some(n), Some(m)) = (fill(&mut a, &mut left), fill(&mut b, &mut right)) else {
            return false;
        };
        if n != m || left[..n] != right[..m] {
            return false;
        }
        if n == 0 {
            return true;
        }
    }
}

/// How two files are told to be the same: byte by byte (`same_bytes`), or as a list tells it (`same_copy`).
pub(crate) type Same = fn(&Path, &Path) -> bool;

/// Whether `a` is a copy of `b`, for what is only shown: the same size and the same date is one, as a copy keeps both and
/// a file written since has another date; only where they differ are the bytes read. A worktree starts with the project's
/// `.claude`, some 1,700 files: opening each and its original held the list up for seconds. Never for a removal, which
/// reads every byte (`offer::remove`).
pub(crate) fn same_copy(a: &Path, b: &Path) -> bool {
    let (Ok(meta_a), Ok(meta_b)) = (std::fs::metadata(a), std::fs::metadata(b)) else {
        return false;
    };
    let dated = matches!((meta_a.modified(), meta_b.modified()), (Ok(a), Ok(b)) if a == b);
    let same = meta_a.is_file() && meta_b.is_file() && meta_a.len() == meta_b.len();
    same && (dated || same_bytes(a, b))
}

/// The first line of what git said, trimmed: a reason stays one line.
pub(crate) fn first_line(text: &str) -> String {
    text.lines().next().unwrap_or_default().trim().to_string()
}

/// Whether the folder `cwd` is the worktree at `path` or inside it, whatever the slashes and the case (Windows): a
/// case read apart elsewhere only keeps one more worktree.
pub(crate) fn inside(cwd: &str, path: &Path) -> bool {
    let plain = |p: &str| p.replace('\\', "/").trim_end_matches('/').to_lowercase();
    let (cwd, path) = (plain(cwd), plain(&path.to_string_lossy()));
    !path.is_empty() && (cwd == path || cwd.starts_with(&format!("{path}/")))
}

/// Whether the folder `a` (as git or a terminal writes it) is the folder `b`, whatever the slashes and the case.
pub(crate) fn same_folder(a: &str, b: &Path) -> bool {
    let plain = |p: &str| p.replace('\\', "/").trim_end_matches('/').to_lowercase();
    plain(a) == plain(&b.to_string_lossy())
}

/// A merge, a rebase, a cherry-pick or a revert under way in the worktree at `path` (an agent that stopped in the
/// middle of resolving a conflict): `git add -A` would stage its conflicts, markers and all, as resolved, and removing
/// the worktree would drop what is under way. One git asked for every name; an error is read as one under way.
pub(crate) fn operation_under_way(path: &Path) -> bool {
    // Not AUTO_MERGE: git 2.4x leaves it after a rebase that ended well (probed 2026-12-24), so it says nothing is under way.
    const UNDER_WAY: [&str; 7] = [
        "BISECT_LOG",
        "sequencer",
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
    ];
    let mut args = vec!["rev-parse"];
    for name in UNDER_WAY {
        args.extend(["--git-path", name]);
    }
    match git(path, &args) {
        // git names each from the worktree's folder (relative there in a main checkout), one per line.
        Ok(found) => {
            let lines: Vec<&str> = found.lines().map(str::trim).collect();
            lines.len() != UNDER_WAY.len() || lines.iter().any(|line| path.join(line).exists())
        }
        Err(_) => true,
    }
}

/// What a cleanup reads of a worktree's files, once: every change, untracked files one by one (an `.env*` is told
/// apart wherever it is), and the ignored ones as they match a pattern, an ignored folder as one entry that git does
/// not walk into: a `node_modules` costs nothing to read (`--ignored` alone walks it, seconds on Windows).
pub(crate) fn status_of(path: &Path) -> Result<String, String> {
    git_raw(
        path,
        &[
            "status",
            "--porcelain",
            "-z",
            "--ignored=matching",
            "--untracked-files=all",
        ],
    )
}

/// The entries of a `status --porcelain -z`: their two letters and their path, a rename's or a copy's former path
/// (the field after it) left out.
pub(crate) fn status_entries(status: &str) -> Vec<(&str, &str)> {
    let mut entries = Vec::new();
    let mut fields = status.split('\0');
    while let Some(field) = fields.next() {
        let (Some(xy), Some(path)) = (field.get(..2), field.get(3..)) else {
            continue;
        };
        if xy.contains('R') || xy.contains('C') {
            fields.next();
        }
        entries.push((xy, path));
    }
    entries
}

/// Whether `path` (as git names it) is an `.env*` file: `.env`, `.env.local`, `.env.example`, `.envrc`.
pub(crate) fn env_file(path: &str) -> bool {
    path.trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase()
        .starts_with(".env")
}

/// What is kept under the ignored folder `dir` (relative to the worktree, ending in `/`): each entry that is not a folder
/// a tool is proven to make again (`rebuild_proof`, added to `built`, with what in it is kept all the same), the system's
/// litter, nor a copy of the user's own (`same` as the file in their checkout `root`); the folder itself when nothing in it
/// goes. A link (a symbolic link, a junction) is kept as a link, never followed; a folder that cannot be read is kept
/// whole.
pub(crate) fn keepers_under(
    worktree: &Path,
    root: &Path,
    dir: &str,
    built: &mut Vec<String>,
    same: Same,
) -> Vec<String> {
    let whole = || vec![dir.to_string()];
    let Ok(entries) = std::fs::read_dir(worktree.join(dir)) else {
        return whole();
    };
    let mut kept = Vec::new();
    let mut gone = Vec::new();
    let mut all = true;
    for entry in entries {
        let Ok(entry) = entry else {
            return whole();
        };
        let child = format!("{dir}{}", entry.file_name().to_string_lossy());
        let Ok(kind) = entry.file_type() else {
            return whole();
        };
        // A junction is a link here, not a folder (std reads reparse points as links on Windows).
        if kind.is_dir() {
            if let Some((_, inner)) = rebuild_proof(worktree, &child) {
                all = false;
                gone.push(format!("{child}/"));
                kept.extend(inner);
                continue;
            }
            let inner = keepers_under(worktree, root, &format!("{child}/"), &mut gone, same);
            if inner.len() != 1 || inner[0] != format!("{child}/") {
                all = false;
            }
            kept.extend(inner);
        } else if kind.is_file()
            && (litter(&child)
                || (!precious(&entry.file_name().to_string_lossy())
                    && same(&entry.path(), &root.join(&child))))
        {
            all = false;
        } else {
            kept.push(child);
        }
    }
    if all {
        whole()
    } else {
        built.extend(gone);
        kept
    }
}

/// What a cleanup does with a worktree, from its status (`status_of`).
#[derive(Debug, Default)]
pub(crate) struct Inventory {
    /// A change a WIP commit takes: any but an `.env*`'s, or a repository of its own inside it.
    pub(crate) wip: bool,
    /// The first such change: what keeps the worktree when one is still there after its WIP commit.
    pub(crate) left: Option<String>,
    /// The `.env*` files already staged: the WIP commit backs them out of the index first.
    pub(crate) staged_env: Vec<String>,
    /// What goes to the kept folder, relative (a folder moved whole ends in `/`): the ignored files nothing makes
    /// again and no copy of the user's own, the `.env*` no commit takes, a repository of its own nested inside.
    pub(crate) keep: Vec<String>,
    /// What of `keep` git does not ignore: the WIP commit leaves it out.
    pub(crate) unignored: Vec<String>,
    /// The ignored folders a tool is proven to make again (`rebuild_proof`): they go with the worktree, what in them is
    /// kept all the same being in `keep`.
    pub(crate) built: Vec<String>,
}

pub(crate) fn inventory(status: &str, root: &Path, path: &Path) -> Inventory {
    inventory_by(status, root, path, same_bytes)
}

/// `inventory`, the user's own copies told by `same`.
pub(crate) fn inventory_by(status: &str, root: &Path, path: &Path, same: Same) -> Inventory {
    let mut found = Inventory::default();
    for (xy, entry) in status_entries(status) {
        if xy == "!!" {
            // A link (a symbolic link, a junction) is kept as a link, never walked: what it points to is not the
            // worktree's, and a rename moves the link alone.
            let link = std::fs::symlink_metadata(path.join(entry.trim_end_matches('/')))
                .is_ok_and(|meta| meta.file_type().is_symlink());
            if link {
                found.keep.push(entry.to_string());
            } else if entry.ends_with('/') {
                if let Some((_, inner)) = rebuild_proof(path, entry) {
                    found.built.push(entry.to_string());
                    found.keep.extend(inner);
                } else {
                    found
                        .keep
                        .extend(keepers_under(path, root, entry, &mut found.built, same));
                }
            } else if !litter(entry)
                && (precious(entry.rsplit('/').next().unwrap_or(entry))
                    || !same(&path.join(entry), &root.join(entry)))
            {
                found.keep.push(entry.to_string());
            }
            continue;
        }
        // Untracked files come one by one: a folder is a repository of its own, which a commit would only point to.
        let nested = xy == "??" && entry.ends_with('/');
        if env_file(entry) || nested {
            if !matches!(xy.as_bytes()[0], b' ' | b'?') {
                found.staged_env.push(entry.to_string());
            }
            // One deleted is in its branch's history.
            if std::fs::symlink_metadata(path.join(entry.trim_end_matches('/'))).is_ok() {
                found.keep.push(entry.to_string());
                found.unignored.push(entry.to_string());
            }
            continue;
        }
        found.wip = true;
        found.left.get_or_insert_with(|| entry.to_string());
    }
    found
}

/// In a test, what is moved or deleted must be in a test's own folder: the scratch root, or the system's temporary
/// folder (the older tests'). Anything else stops the test.
#[cfg(test)]
pub(crate) fn assert_test_folder(path: &Path) {
    let temp = dunce::canonicalize(std::env::temp_dir()).unwrap_or_else(|_| std::env::temp_dir());
    assert!(
        super::scratch::in_scratch(path) || inside(&path.to_string_lossy(), &temp),
        "a removal reached {} outside the test's folders",
        path.display()
    );
}

/// How many moved files a cleanup names: the others are counted.
pub(crate) const MOVED_NAMED: usize = 5;

/// The files a cleanup moved out of a worktree before removing it, into `folder`: `.kept\<worktree>` beside
/// the worktrees.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Moved {
    pub worktree: String,
    pub folder: String,
    /// The first of them (`MOVED_NAMED`), as git names them: a folder moved whole ends in `/`.
    pub files: Vec<String>,
    pub count: usize,
}

/// The folder beside the worktrees where a cleanup moves what it keeps of a worktree it removes, one folder per worktree.
pub const KEPT_FOLDER: &str = ".kept";

/// The folder beside the worktrees where a removed worktree waits to be deleted: its work saved, its kept files moved.
/// Whatever an app quit mid-deletion leaves there goes with the next clean-up of leftovers.
pub(crate) const TRASH_FOLDER: &str = ".trash";

/// The folder where the worktree `name` keeps `keep`: `.kept\<name>` beside the worktrees, or `.kept\<name>-2`… when
/// one of them is there already (a cleanup an app quit stopped is taken up where it was, into the same folder): nothing
/// kept is ever overwritten.
pub(crate) fn kept_folder(dir: &Path, name: &str, keep: &[String]) -> PathBuf {
    let base = dir.join(KEPT_FOLDER);
    (1..)
        .map(|n| {
            if n == 1 {
                base.join(name)
            } else {
                base.join(format!("{name}-{n}"))
            }
        })
        .find(|folder| {
            keep.iter().all(|rel| {
                std::fs::symlink_metadata(folder.join(rel.trim_end_matches('/'))).is_err()
            })
        })
        .expect("a folder no kept file is in")
}

/// Moves `keep` out of the worktree at `path` into `folder`, each at its place there: a rename, on the same disk,
/// nothing copied and nothing left halfway. What was moved; and, when one could not be, why, the others staying where
/// they are. Then checks that each one moved is in `folder` and no longer in the worktree.
pub(crate) fn move_keepers(
    path: &Path,
    folder: &Path,
    keep: &[String],
) -> (Vec<String>, Option<String>) {
    let mut moved = Vec::new();
    #[cfg(test)]
    {
        assert_test_folder(path);
        assert_test_folder(folder);
    }
    for entry in keep {
        let rel = entry.trim_end_matches('/');
        let (from, to) = (path.join(rel), folder.join(rel));
        let made = to.parent().map_or(Ok(()), std::fs::create_dir_all);
        if let Err(err) = made.and_then(|()| std::fs::rename(&from, &to)) {
            let shown = folder.display();
            return (
                moved,
                Some(format!("{entry} could not be moved to {shown}: {err}")),
            );
        }
        moved.push(entry.clone());
    }
    let astray = moved.iter().find(|entry| {
        let rel = entry.trim_end_matches('/');
        let there = std::fs::symlink_metadata(folder.join(rel)).is_ok();
        let still = std::fs::symlink_metadata(path.join(rel)).is_ok();
        !there || still
    });
    let failed = astray.map(|entry| format!("{entry} is not where it was moved"));
    (moved, failed)
}

/// The `.trash` of the folder of worktrees `dir`, made when missing. Refused when it is a link: what stands in it is
/// deleted without asking whose it is, and there it would be somebody else's.
pub(crate) fn trash_in(dir: &Path) -> Result<PathBuf, String> {
    let trash = dir.join(TRASH_FOLDER);
    std::fs::create_dir_all(&trash).map_err(|err| format!("no {TRASH_FOLDER} folder: {err}"))?;
    if !is_real_dir(&trash) {
        return Err(format!(
            "{} is a link to another folder: nothing is removed while it is",
            trash.display()
        ));
    }
    Ok(trash)
}

/// Takes the worktree `name` at `path` away for deletion: its folder renamed whole into `.trash` beside the worktrees
/// (at once: a process that holds a file in it refuses the rename, and the worktree stays as it was, never half
/// deleted). Where it went, to delete once git's record of it is dropped (`forget`).
pub(crate) fn take_away(dir: &Path, name: &str, path: &Path) -> Result<PathBuf, String> {
    #[cfg(test)]
    {
        assert_test_folder(dir);
        assert_test_folder(path);
    }
    let trash = trash_in(dir)?;
    let to = (1..)
        .map(|n| {
            if n == 1 {
                trash.join(name)
            } else {
                trash.join(format!("{name}-{n}"))
            }
        })
        .find(|to| std::fs::symlink_metadata(to).is_err())
        .expect("a free name in the trash");
    // Written before the rename: an app closed between the rename and git's forgetting finishes it at its next start,
    // and only what this journal names (`JOURNAL_FOLDER`), never a worktree whose folder is only missing.
    let journal = journal_of(dir, &to);
    std::fs::create_dir_all(dir.join(JOURNAL_FOLDER))
        .and_then(|()| std::fs::write(&journal, path.to_string_lossy().as_bytes()))
        .map_err(|err| format!("the removal could not be written down first: {err}"))?;
    std::fs::rename(path, &to).map_err(|err| {
        let _ = std::fs::remove_file(&journal);
        format!("its folder could not be moved away, a program may hold a file in it: {err}")
    })?;
    Ok(to)
}

/// The folder beside the worktrees where each removal writes, before its rename, what it takes away.
pub(crate) const JOURNAL_FOLDER: &str = ".journal";

/// The journal entry of the folder `to` taken into `.trash`: its name there, holding the worktree's path.
pub(crate) fn journal_of(dir: &Path, to: &Path) -> PathBuf {
    let name = to
        .file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
    dir.join(JOURNAL_FOLDER).join(format!("{name}.path"))
}

/// Drops git's record of the worktree whose folder was at `path`, now gone: `worktree remove` of a folder that is gone
/// drops that one alone, where a `prune` would drop every other one too. One at a time: two at once race in git's list.
/// Once more after a failure. Listed still, its branch reads as checked out and stays; the clean-up of leftovers drops it.
pub(crate) fn forget(root: &Path, path: &Path) -> Result<(), String> {
    let shown = path.to_string_lossy();
    git(root, &["worktree", "remove", &shown])
        .or_else(|_| git(root, &["worktree", "remove", &shown]))
        .map(|_| ())
}

/// Deletes the worktree folders `trash` took away, all at once (`in_parallel`): what takes long, a `node_modules`'s
/// thousands of files. A link (pnpm's junctions) goes as a link, never followed (std's `remove_dir_all`), and a path
/// past Windows' 260 characters is reached all the same (std's long paths). What a process still holds stays in
/// `.trash`, its work saved already: the clean-up of leftovers deletes it. A `.trash` that is a link is never emptied:
/// it holds the folders of whatever it points to (Darkseid's review 4, 2026-12-24).
pub(crate) fn delete_trash(trash: &[PathBuf]) {
    let trash: Vec<PathBuf> = trash
        .iter()
        .filter(|folder| {
            let own = folder.parent().is_some_and(is_real_dir);
            if !own {
                log::warn!(
                    "{} not deleted: it is reached through a link",
                    folder.display()
                );
            }
            own
        })
        .cloned()
        .collect();
    let trash = trash.as_slice();
    #[cfg(test)]
    trash.iter().for_each(|folder| assert_test_folder(folder));
    for (folder, deleted) in trash
        .iter()
        .zip(in_parallel(trash, |folder| std::fs::remove_dir_all(folder)))
    {
        if let Err(err) = deleted {
            log::warn!("mission: {} not deleted yet: {err}", folder.display());
        }
    }
}

/// The worktrees a cleanup works on now, by folder: a second cleanup of the same ones (a second call while the first
/// runs, the leftovers' while a mission's runs) never starts on them.
pub(crate) static CLEANING: std::sync::LazyLock<Mutex<std::collections::HashSet<String>>> =
    std::sync::LazyLock::new(Default::default);

/// Worktree folders held by a cleanup until it is dropped.
pub(crate) struct Claim(Vec<String>);

impl Drop for Claim {
    fn drop(&mut self) {
        let mut held = crate::sync::lock(&CLEANING);
        for key in &self.0 {
            held.remove(key);
        }
    }
}

/// Holds every one of `paths`, or none when one is held already.
pub(crate) fn claim(paths: &[PathBuf]) -> Option<Claim> {
    let keys: Vec<String> = paths
        .iter()
        .map(|path| {
            path.to_string_lossy()
                .replace('\\', "/")
                .trim_end_matches('/')
                .to_lowercase()
        })
        .collect();
    let mut held = crate::sync::lock(&CLEANING);
    if keys.iter().any(|key| held.contains(key)) {
        return None;
    }
    held.extend(keys.iter().cloned());
    Some(Claim(keys))
}

/// A worktree as `git worktree list --porcelain` lists it.
pub(crate) struct Listed {
    pub(crate) path: String,
    /// Its branch's short name; none on a detached HEAD.
    pub(crate) branch: Option<String>,
    pub(crate) locked: bool,
    /// Its folder is gone.
    pub(crate) prunable: bool,
}

pub(crate) fn listed_worktrees(root: &Path) -> Result<Vec<Listed>, String> {
    let list = git(root, &["worktree", "list", "--porcelain"])?;
    let mut listed: Vec<Listed> = Vec::new();
    for line in list.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            listed.push(Listed {
                path: path.to_string(),
                branch: None,
                locked: false,
                prunable: false,
            });
        } else if let Some(last) = listed.last_mut() {
            if let Some(branch) = line.strip_prefix("branch refs/heads/") {
                last.branch = Some(branch.to_string());
            } else if line == "locked" || line.starts_with("locked ") {
                last.locked = true;
            } else if line == "prunable" || line.starts_with("prunable ") {
                last.prunable = true;
            }
        }
    }
    Ok(listed)
}

pub(crate) fn is_ancestor(dir: &Path, ancestor: &str, of: &str) -> bool {
    git(dir, &["merge-base", "--is-ancestor", ancestor, of]).is_ok()
}

/// Whether the worktree or branch name `name` (a branch without its `dummyplane/`) is a live mission's (`live`, their
/// slugs): its own, or one of its agents' (`<slug>-…`). A past mission whose name only starts like a live one's is left
/// too: never a live mission's worktree.
pub(crate) fn live_name(name: &str, live: &[String]) -> bool {
    live.iter()
        .filter(|slug| !slug.is_empty())
        .any(|slug| name == slug || name.starts_with(&format!("{slug}-")))
}

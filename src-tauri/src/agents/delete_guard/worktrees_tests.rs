//! The tests of the guard on worktrees: where one is made, and what an agent deletes in the ones it made. The folders
//! are real, as git lays them out; only command strings are judged, nothing is ever run.

use std::path::PathBuf;

use super::*;
use crate::mission::MADE_BY;

/// Where the worktrees were before the setting, and where the new ones go.
const BESIDE: &str = "proj.worktrees";
const INSIDE: &str = "proj/.dummyplane/worktrees";

/// A project with two linked worktrees in one folder (`BESIDE`, or `INSIDE`), `mine` made by the node `n1` and `theirs` by `n2`, one in
/// `.claude/worktrees`, and another repository beside it.
struct Layout {
    _parent: tempfile::TempDir,
    parent: String,
    project: String,
}

fn forward(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

impl Layout {
    fn new() -> Self {
        Self::with(BESIDE)
    }

    fn with(home: &str) -> Self {
        let parent = crate::mission::real_temp_dir();
        let project = parent.path().join("proj");
        std::fs::create_dir_all(project.join(".git")).unwrap();
        std::fs::create_dir_all(project.join("src-tauri")).unwrap();
        std::fs::create_dir_all(parent.path().join("other").join(".git")).unwrap();
        let home = parent.path().join(home);
        for (folder, name, node) in [
            (home.join("mine"), "mine", Some("n1")),
            (home.join("theirs"), "theirs", Some("n2")),
            (home.join("unmarked"), "unmarked", None),
            (
                project.join(".claude").join("worktrees").join("old"),
                "old",
                None,
            ),
        ] {
            let record = project.join(".git").join("worktrees").join(name);
            std::fs::create_dir_all(&record).unwrap();
            std::fs::create_dir_all(folder.join("src-tauri").join("target").join("debug")).unwrap();
            std::fs::write(
                folder.join(".git"),
                format!("gitdir: {}\n", forward(&record)),
            )
            .unwrap();
            if let Some(node) = node {
                std::fs::write(record.join(MADE_BY), node).unwrap();
            }
        }
        Layout {
            parent: forward(parent.path()),
            project: forward(&project),
            _parent: parent,
        }
    }

    /// The guard of the node `n1`, started in `folder`.
    fn guard(&self, folder: &str) -> Guard {
        let mut guard = Guard::new(Some(folder), Some(folder), None, &[], cfg!(windows));
        guard.node = Some("n1".into());
        guard
    }

    /// `text` with the folders filled in: `{p}` the parent, `{drive}` the same as Git Bash writes it (`/d/…`),
    /// `{back}` with backslashes.
    fn fill(&self, text: &str) -> String {
        let drive = match self.parent.split_once(':') {
            Some((letter, rest)) => format!("/{}{rest}", letter.to_lowercase()),
            None => self.parent.clone(),
        };
        let back = if cfg!(windows) {
            self.parent.replace('/', "\\")
        } else {
            self.parent.clone()
        };
        text.replace("{p}", &self.parent)
            .replace("{drive}", &drive)
            .replace("{back}", &back)
    }

    fn judged(&self, folder: &str, shell: Shell, command: &str) -> Option<Verdict> {
        self.guard(folder)
            .check(shell, &self.fill(command), &|_| Some(true))
    }

    #[track_caller]
    fn refused(&self, folder: &str, shell: Shell, command: &str) {
        let verdict = self
            .judged(folder, shell, command)
            .unwrap_or_else(|| panic!("{command}: not refused"));
        assert!(verdict.deny, "{command}: {}", verdict.reason);
        for told in [
            "make_worktree".to_string(),
            format!("{}/.dummyplane/worktrees", self.project),
        ] {
            assert!(
                verdict.reason.contains(&told),
                "{command}: {}",
                verdict.reason
            );
        }
    }

    #[track_caller]
    fn passes(&self, folder: &str, shell: Shell, command: &str) {
        assert_eq!(self.judged(folder, shell, command), None, "{command}");
    }

    #[track_caller]
    fn asks(&self, folder: &str, shell: Shell, command: &str) {
        let verdict = self
            .judged(folder, shell, command)
            .unwrap_or_else(|| panic!("{command}: not asked"));
        assert!(!verdict.deny, "{command}: {}", verdict.reason);
    }
}

#[test]
fn a_worktree_made_elsewhere_than_in_the_projects_folder_is_refused() {
    let at = Layout::new();
    for command in [
        "git worktree add .claude/worktrees/x",
        "git worktree add .claude/worktrees/x -b feat/x main",
        "git worktree add -b feat/x ../x main",
        "git worktree add {p}/x",
        "git worktree add {drive}/x",
        "git worktree add \"{back}/x\"",
        "git worktree add /elsewhere/x",
        // The folder itself, and one that only looks like it.
        "git worktree add .dummyplane/worktrees",
        // The folder they were in before.
        "git worktree add ../proj.worktrees/x",
        "git worktree add ../proj.worktrees-old/x",
        "git worktree add ../proj.worktrees/../x",
        "git -C {p}/proj worktree add ../x",
        "cd src-tauri && git worktree add ../../x",
        "cd {p}/proj.worktrees/mine && git worktree add ../../x",
        "W={p}/x; git worktree add \"$W\" main",
        "for n in a b; do git worktree add .claude/worktrees/$n; done",
        "bash -c 'git worktree add ../x'",
        "git fetch && git worktree add --detach ../x && cd ../x",
    ] {
        at.refused(&at.project, Shell::Bash, command);
    }
    for command in [
        "git worktree add ..\\x",
        "git worktree add {back}\\x -b x",
        "Set-Location src-tauri; git worktree add ..\\.claude\\worktrees\\x",
        "$w = '{back}\\x'; git worktree add $w",
    ] {
        if cfg!(windows) {
            at.refused(&at.project, Shell::PowerShell, command);
        }
    }
    // From a linked worktree the folder is the same: the project's, never one beside the worktree.
    let mine = format!("{}/proj.worktrees/mine", at.parent);
    // Nor inside another worktree of the folder.
    at.refused(&mine, Shell::Bash, "git worktree add .claude/worktrees/x");
    at.refused(&mine, Shell::Bash, "git worktree add ../../x");
}

#[test]
fn a_worktree_in_the_projects_folder_or_that_cannot_be_read_goes_on() {
    let at = Layout::with(INSIDE);
    for command in [
        "git worktree add .dummyplane/worktrees/x",
        "git worktree add -b feat/x .dummyplane/worktrees/x main",
        "git worktree add {p}/proj/.dummyplane/worktrees/x",
        "git worktree add {p}/proj/.dummyplane/worktrees/feat/x",
        "git worktree add {drive}/proj/.dummyplane/worktrees/x",
        "git worktree add \"{back}/proj/.dummyplane/worktrees/x\"",
        "git -C .. -C proj worktree add .dummyplane/worktrees/x",
        "for n in a b; do git worktree add .dummyplane/worktrees/$n; done",
        // Nothing tells where it goes, or which repository it is.
        "git worktree add \"$UNSET\"",
        "git worktree add \"$UNSET/x\"",
        "git worktree add ../$name",
        "git worktree add \"$(mktemp -d)/$x\"",
        "git -C \"$REPO\" worktree add ../x",
        "cd \"$REPO\" && git worktree add ../x",
        "cd not-there-yet && git worktree add ../x",
        "git --git-dir={p}/other/.git worktree add ../x",
        "GIT_DIR={p}/other/.git git worktree add ../x",
        "export GIT_DIR={p}/other/.git; git worktree add ../x",
        "git worktree add --unheard-of y ../x",
        // Another repository has its own folder.
        "git -C {p}/other worktree add ../x",
        "cd {p}/other && git worktree add ../x",
        "git worktree list",
        "git worktree remove ../x",
        "git worktree prune",
    ] {
        at.passes(&at.project, Shell::Bash, command);
    }
    let mine = format!("{}/proj/.dummyplane/worktrees/mine", at.parent);
    at.passes(&mine, Shell::Bash, "git worktree add ../x");
    // A session started outside git has no project.
    at.passes(&at.parent, Shell::Bash, "git -C proj worktree add ../x");
}

#[test]
fn claudes_own_tool_makes_no_worktree_but_goes_into_one() {
    let at = Layout::new();
    let call = |folder: &str, input: Value| {
        let url = with_scope("http://127.0.0.1:1/hook/claude/n1?t=tok", Path::new(folder));
        let json = json!({
            "hook_event_name": "PreToolUse",
            "tool_name": "EnterWorktree",
            "tool_input": input,
            "cwd": folder,
        });
        decide(&json, &url, cfg!(windows))
    };
    for input in [json!({}), json!({ "name": "x" }), json!({ "path": "" })] {
        let refused = call(&at.project, input.clone()).unwrap_or_else(|| panic!("{input}"));
        let output = &refused["hookSpecificOutput"];
        assert_eq!(output["permissionDecision"], "deny");
        let reason = output["permissionDecisionReason"].as_str().unwrap();
        assert!(reason.contains("make_worktree"), "{reason}");
        assert!(reason.contains("proj/.dummyplane/worktrees"), "{reason}");
    }
    let mine = format!("{}/proj.worktrees/mine", at.parent);
    assert_eq!(call(&at.project, json!({ "path": mine })), None);
    // Outside git, Claude's hooks may make it another way.
    assert_eq!(call(&at.parent, json!({ "name": "x" })), None);
}

#[test]
fn an_agent_clears_build_output_in_a_worktree_it_made() {
    let at = Layout::new();
    for command in [
        "rm -rf {p}/proj.worktrees/mine/src-tauri/target",
        "rm -rf {drive}/proj.worktrees/mine/src-tauri/target",
        "rm -rf \"{back}/proj.worktrees/mine/src-tauri/target\"",
        "rm -rf ../proj.worktrees/mine/node_modules ../proj.worktrees/mine/dist",
        "rm -rf ../proj.worktrees/mine/src-tauri/target/*",
        "rm -rf ../proj.worktrees/mine/src-tauri/target/$profile",
        "cd ../proj.worktrees/mine && rm -rf src-tauri/target",
        "find ../proj.worktrees/mine/src-tauri/target -name '*.o' -delete",
    ] {
        at.passes(&at.project, Shell::Bash, command);
    }
    if cfg!(windows) {
        at.passes(
            &at.project,
            Shell::PowerShell,
            "Remove-Item -Recurse -Force {back}\\proj.worktrees\\mine\\src-tauri\\target",
        );
        at.passes(
            &at.project,
            Shell::Bash,
            "cmd /c \"rd /s /q {back}\\proj.worktrees\\mine\\dist\"",
        );
    }
    // From another worktree too: what counts is whose it is.
    let old = format!("{}/.claude/worktrees/old", at.project);
    at.passes(&old, Shell::Bash, "rm -rf {p}/proj.worktrees/mine/dist");
}

#[test]
fn the_worktree_itself_its_git_link_and_the_others_still_ask() {
    let at = Layout::new();
    for command in [
        "rm -rf {p}/proj.worktrees/mine",
        "rm -rf {drive}/proj.worktrees/mine/",
        "rm -rf \"{back}/proj.worktrees/mine\"",
        "rm -rf ../proj.worktrees/mine/*",
        "rm -rf ../proj.worktrees/mine/$x",
        "rm -rf ../proj.worktrees/mine/dist/..",
        "cd ../proj.worktrees/mine && rm -rf .",
        "cd ../proj.worktrees/mine && rm -rf *",
        "find ../proj.worktrees/mine -delete",
        "rm -rf ../proj.worktrees/mine/.git",
        "rm -rf ../proj.worktrees/mine/.git.",
        "rm -rf ../proj.worktrees/mine/.claude/worktrees",
        "rm -rf ../proj.worktrees",
        "rm -rf ../proj.worktrees/*",
        "rm -rf ../proj.worktrees/$name",
        "rm -rf ../proj.worktrees/*/dist",
        "rm -rf ../proj.worktrees/theirs",
        "rm -rf ../proj.worktrees/theirs/src-tauri/target",
        "rm -rf ../proj.worktrees/mine/dist ../proj.worktrees/theirs/dist",
        "rm -rf ../proj.worktrees/unmarked/src-tauri/target",
        "rm -rf ../proj.worktrees/none/dist",
        "rm -rf ../proj.worktrees/mine/../theirs/dist",
    ] {
        at.asks(&at.project, Shell::Bash, command);
    }
    // Another node's agent, or a session whose node is not told, has none of it.
    let command = at.fill("rm -rf {p}/proj.worktrees/mine/dist");
    for node in [Some("n2".to_string()), None] {
        let mut guard = at.guard(&at.project);
        guard.node = node.clone();
        assert!(
            guard
                .check(Shell::Bash, &command, &|_| Some(true))
                .is_some_and(|verdict| !verdict.deny),
            "{node:?}"
        );
    }
    // A repository of its own inside the worktree is not what a build makes again.
    let inner = Path::new(&at.parent).join("proj.worktrees/mine/vendor/lib");
    std::fs::create_dir_all(inner.join(".git")).unwrap();
    at.asks(
        &at.project,
        Shell::Bash,
        "rm -rf ../proj.worktrees/mine/vendor/lib",
    );
    at.asks(
        &at.project,
        Shell::Bash,
        "rm -rf ../proj.worktrees/mine/vendor/lib/out",
    );
}

/// The folder of the worktrees is inside the project by default: an agent started in the project does not have what the
/// others make there for its own.
#[test]
fn an_agent_of_the_project_is_asked_before_it_deletes_what_others_make_inside_it() {
    let at = Layout::with(INSIDE);
    let home = Path::new(&at.project).join(".dummyplane/worktrees");
    std::fs::create_dir_all(home.join(".kept/old")).unwrap();
    for command in [
        "rm -rf .dummyplane",
        "rm -rf .dummyplane/worktrees",
        "rm -rf .dummyplane/worktrees/*",
        "rm -rf .dummyplane/worktrees/$name",
        "rm -rf .dummyplane/worktrees/mine",
        "rm -rf .dummyplane/worktrees/theirs",
        "rm -rf {p}/proj/.dummyplane/worktrees/theirs/src-tauri/target",
        "rm -rf .dummyplane/worktrees/unmarked/dist",
        "rm -rf .dummyplane/worktrees/.kept/old",
        "rm -rf src/../.dummyplane/worktrees/theirs",
        "cd .dummyplane && rm -rf worktrees",
        "git clean -fdx",
        "git clean -fd -x",
        "git clean -fdX",
    ] {
        at.asks(&at.project, Shell::Bash, command);
    }
    for command in [
        "rm -rf src-tauri/target",
        "rm -rf node_modules dist",
        "rm -rf dist/$name",
        "rm -rf .dummyplane/worktrees/mine/src-tauri/target",
        "cd .dummyplane/worktrees/mine && rm -rf dist",
        // git leaves what is ignored, and a repository in another.
        "git clean -fd",
    ] {
        at.passes(&at.project, Shell::Bash, command);
    }
    // An agent started in a worktree there has that one, and none of the rest of the folder or the project.
    let mine = format!("{}/.dummyplane/worktrees/mine", at.project);
    at.passes(&mine, Shell::Bash, "rm -rf src-tauri/target dist");
    for command in [
        "rm -rf ../theirs",
        "rm -rf ../../../src-tauri",
        "rm -rf ../.kept",
    ] {
        at.asks(&mine, Shell::Bash, command);
    }
}

/// A scratch folder another agent was heard to use is that agent's; one nobody else was, in the project, goes on.
#[test]
fn anothers_scratch_folder_is_asked_and_ones_own_goes_on() {
    use crate::worktrees::scratch_files;
    let at = Layout::with(INSIDE);
    let root = Path::new(&at.project).join(".dummyplane/worktrees/.scratch");
    for name in ["rig", "logs", "both"] {
        std::fs::create_dir_all(root.join(name).join("out")).unwrap();
    }
    let heard = |node: &str, name: &str| {
        let file = format!("{}/{name}/x.log", forward(&root));
        let json =
            json!({ "tool_name": "Write", "tool_input": { "file_path": file }, "cwd": at.project });
        scratch_files::note(node, &json, Some(&at.project));
    };
    heard("n1", "logs");
    heard("n2", "rig");
    heard("n1", "both");
    heard("n2", "both");
    let own = "rm -rf .dummyplane/worktrees/.scratch";
    at.passes(&at.project, Shell::Bash, &format!("{own}/logs/out"));
    at.passes(&at.project, Shell::Bash, &format!("{own}/logs"));
    for others in ["", "/*", "/rig", "/rig/out", "/both"] {
        at.asks(&at.project, Shell::Bash, &format!("{own}{others}"));
    }
}

/// Under Full auto, what is in no commit is thrown away only where it is the agent's own.
#[test]
fn uncommitted_work_is_thrown_away_only_in_the_agents_own_checkout() {
    let at = Layout::with(INSIDE);
    let judged = |folder: &str, command: &str| {
        let mut guard = at.guard(folder);
        guard.full_auto = true;
        guard.unattended = true;
        guard.check(Shell::Bash, &at.fill(command), &|_| Some(true))
    };
    let other = Path::new(&at.parent).join("another");
    std::fs::create_dir_all(other.join(".git")).unwrap();
    for command in [
        "git -C {p}/another reset --hard",
        "cd {p}/another && git reset --hard HEAD~1",
        "git -C {p}/another checkout .",
        "git -C {p}/another restore a.txt",
        "git -C {p}/another stash clear",
        "git -C .dummyplane/worktrees/theirs reset --hard",
        "git -C .dummyplane/worktrees/unmarked checkout -f main",
        "cd \"$somewhere\" && git reset --hard",
        "bash -c 'git -C {p}/another reset --hard'",
    ] {
        let verdict = judged(&at.project, command);
        assert!(
            verdict
                .as_ref()
                .is_some_and(|verdict| verdict.deny && verdict.reason.contains("no commit")),
            "{command}: {verdict:?}"
        );
    }
    for command in [
        "git reset --hard",
        "git checkout -- src",
        "git -C {p}/proj/src stash drop",
        "git -C .dummyplane/worktrees/mine reset --hard",
        "cd .dummyplane/worktrees/mine/src && git checkout .",
        // Nothing uncommitted goes with these.
        "git -C {p}/another status",
        "git -C {p}/another checkout main",
        "git -C {p}/another reset --soft HEAD~1",
    ] {
        let verdict = judged(&at.project, command);
        assert!(verdict.is_none(), "{command}: {verdict:?}");
    }
    // An agent started in a worktree has that one, not the project around it.
    let mine = format!("{}/.dummyplane/worktrees/mine", at.project);
    assert!(judged(&mine, "git reset --hard").is_none());
    assert!(judged(&mine, "git -C ../../.. reset --hard").is_some());
    // Without Full auto the guard says what it always did.
    let guard = at.guard(&at.project);
    let before = guard.check(
        Shell::Bash,
        &at.fill("git -C {p}/another reset --hard"),
        &|_| Some(true),
    );
    assert!(before.is_none(), "{before:?}");
}

/// A worktree whose `.git` names another repository than the project beside it is nobody's here.
#[test]
fn a_worktree_linked_elsewhere_still_asks() {
    let at = Layout::new();
    let mine = Path::new(&at.parent).join("proj.worktrees/mine/.git");
    let record = Path::new(&at.parent).join("other/.git/worktrees/mine");
    std::fs::create_dir_all(&record).unwrap();
    std::fs::write(record.join(MADE_BY), "n1").unwrap();
    std::fs::write(mine, format!("gitdir: {}\n", forward(&record))).unwrap();
    at.asks(
        &at.project,
        Shell::Bash,
        "rm -rf ../proj.worktrees/mine/dist",
    );
}

/// The worktree `make_worktree` really makes, not one this test writes: the guard must know whose it is.
#[test]
fn the_worktree_the_tool_really_makes_is_known_as_its_agents() {
    let Some((_parent, project)) = git_tests::repository() else {
        return;
    };
    let made = crate::mission::make(&project, "n1", "Warm cache", None, None, false).unwrap();
    let dist = format!("rm -rf {}/dist", forward(&PathBuf::from(&made.path)));
    let folder = forward(&project);
    for (node, passes) in [("n1", true), ("n2", false)] {
        let mut guard = Guard::new(Some(&folder), Some(&folder), None, &[], cfg!(windows));
        guard.node = Some(node.into());
        let verdict = guard.check(Shell::Bash, &dist, &|_| Some(true));
        assert_eq!(verdict.is_none(), passes, "{node}: {verdict:?}");
    }
}

#[test]
fn the_node_is_read_from_the_hooks_url() {
    let url = with_scope(
        "http://127.0.0.1:1/hook/claude/n-1_a?t=tok",
        Path::new("/w"),
    );
    assert_eq!(node_of(&url), Some("n-1_a"));
    assert_eq!(node_of("/hook/claude/n1"), Some("n1"));
    assert_eq!(node_of("/hook/claude/?t=x"), None);
    assert_eq!(node_of(""), None);
}

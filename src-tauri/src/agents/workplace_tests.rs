use std::path::Path;

use serde_json::json;

use super::*;

const PROJECT: &str = "D:/code/example-project";
const AUTH: &str = "D:/code/example-project.worktrees/auth";
const MENU: &str = "D:/code/example-project.worktrees/menu";

/// The folders a command speaks for, on Windows, its shell standing in the project: `+` where it works.
fn said(tool: &str, command: &str) -> Vec<String> {
    signs_of(tool == "PowerShell", command, PROJECT, true)
        .into_iter()
        .map(|sign| format!("{}{}", if sign.works { "+" } else { "" }, sign.folder))
        .collect()
}

fn bash(command: &str) -> Vec<String> {
    said("Bash", command)
}

/// The checkouts of a project with two worktrees, a submodule and a throwaway repository elsewhere, on no disk.
fn checkouts(folder: &str) -> Option<Checkout> {
    let common = format!("{PROJECT}/.git");
    let of = |root: &str, common: &str| Checkout {
        root: root.to_string(),
        common: common.to_string(),
    };
    let known = [
        of(&format!("{PROJECT}/api"), &format!("{common}/modules/api")),
        of("D:/temp/trial", "D:/temp/trial/.git"),
        of(AUTH, &common),
        of(MENU, &common),
        of(PROJECT, &common),
    ];
    known
        .into_iter()
        .find(|checkout| within(folder, &checkout.root, true))
}

/// One agent started in the project, and the calls it makes.
struct Session {
    places: Workplaces,
    calls: usize,
    id: &'static str,
    chat: bool,
}

impl Session {
    fn new() -> Self {
        Session {
            places: Workplaces::default(),
            calls: 0,
            id: "s1",
            chat: false,
        }
    }

    fn hear(&mut self, mut body: Value) -> Option<String> {
        self.calls += 1;
        let id = format!("toolu_{}", self.calls);
        let fields = body.as_object_mut().unwrap();
        fields.entry("tool_use_id").or_insert(json!(id));
        fields.entry("cwd").or_insert(json!(PROJECT));
        fields.entry("session_id").or_insert(json!(self.id));
        let call = call_in(&body, Some(PROJECT), self.chat, true)?;
        self.places.hear("thor", call.find_with(checkouts))
    }

    fn bash(&mut self, command: &str) -> Option<String> {
        self.hear(json!({ "tool_name": "Bash", "tool_input": { "command": command } }))
    }

    fn write(&mut self, file: &str) -> Option<String> {
        self.hear(json!({ "tool_name": "Write", "tool_input": { "file_path": file } }))
    }
}

#[test]
fn a_command_speaks_for_the_folder_it_goes_to_and_works_there_or_reads() {
    assert_eq!(
        bash("cd D:/code/example-project.worktrees/auth && git log --oneline -3 | head"),
        [AUTH]
    );
    // Git Bash's own way to write the drive, quoted, after something else.
    assert_eq!(
        bash(
            "mkdir -p /d/temp/x; cd \"/d/code/example-project.worktrees/auth\" && git commit -qm fix"
        ),
        [AUTH.to_string(), format!("+{AUTH}")]
    );
    assert_eq!(
        bash(
            "cd ../example-project.worktrees/auth/src && node node_modules/vitest/vitest.mjs run > /d/temp/out.log 2>&1"
        ),
        [
            format!("{AUTH}/src"),
            "+D:/temp".into(),
            format!("+{AUTH}/src")
        ]
    );
    assert_eq!(
        said(
            "PowerShell",
            "Set-Location D:\\code\\example-project.worktrees\\auth; Get-Content a.ts | Select-Object -First 3"
        ),
        [AUTH]
    );
    assert_eq!(
        said(
            "PowerShell",
            "cd D:\\code\\example-project.worktrees\\auth; cargo test"
        ),
        [AUTH.to_string(), format!("+{AUTH}")]
    );
}

#[test]
fn git_c_speaks_for_its_folder_alone() {
    assert_eq!(
        bash("git -C D:/code/example-project.worktrees/auth status --short"),
        [AUTH]
    );
    assert_eq!(
        bash("git -c core.longpaths=true -C ../example-project.worktrees/auth merge main"),
        [format!("+{AUTH}")]
    );
    assert_eq!(bash("git status --short"), [PROJECT]);
    assert_eq!(
        bash("git merge --ff-only fix/auth"),
        [format!("+{PROJECT}")]
    );
}

#[test]
fn a_path_only_named_says_nothing() {
    assert!(bash("cat D:/code/example-project.worktrees/auth/src/a.ts").is_empty());
    assert!(bash("grep -rn x D:/code/example-project.worktrees/auth | head; sleep 5").is_empty());
    // What a script holds is its text, not a command that runs.
    assert!(
        bash("cat > /d/temp/a.sh <<'E'\ncd D:/code/example-project.worktrees/auth && git commit -m x\nE")
            .iter()
            .all(|said| !said.contains("auth"))
    );
    // Nobody knows where a variable leads.
    assert!(bash("cd \"$W\" && git commit -qm fix").is_empty());
}

#[test]
fn a_file_written_by_a_redirection_is_work_in_its_folder() {
    assert_eq!(
        bash("cat > D:/code/example-project.worktrees/auth/src/a.ts <<'E'\nx\nE"),
        [format!("+{AUTH}/src")]
    );
    assert_eq!(
        bash("cd D:/code/example-project.worktrees/auth && echo x >> notes.md"),
        [AUTH.to_string(), format!("+{AUTH}")]
    );
}

#[test]
fn a_subshell_s_cd_ends_with_it() {
    assert_eq!(
        bash("(cd D:/code/example-project.worktrees/auth && git log -1); git commit -qm fix"),
        [AUTH.to_string(), format!("+{PROJECT}")]
    );
}

#[test]
fn a_script_from_elsewhere_is_no_work_where_it_runs() {
    assert_eq!(
        bash("cd D:/code/example-project.worktrees/auth && python D:/temp/look.py"),
        [AUTH]
    );
    assert_eq!(
        bash("cd D:/code/example-project.worktrees/auth && python - <<'E'\nopen('a.ts','w')\nE"),
        [AUTH.to_string(), format!("+{AUTH}")]
    );
}

/// The user, 2026-11-29: "agents need to show what worktree they are working in". Regression: since worktrees stand in
/// `<project>.worktrees`, every one read "example-project (main)", its shell put back there after each command.
#[test]
fn an_agent_at_work_in_a_worktree_is_shown_there_from_its_first_work() {
    let mut thor = Session::new();
    assert_eq!(thor.bash("cat D:/temp/rules.md"), None);
    assert_eq!(
        thor.bash("cd D:/code/example-project.worktrees/auth && pnpm install"),
        Some(AUTH.into())
    );
    // Told once, however long it works there, and whatever it runs or reads elsewhere in between.
    for command in [
        "sed -n 1,9p D:/code/example-project/src/a.ts",
        "cd D:/code/example-project && git log --oneline -3",
        "cd D:/code/example-project.worktrees/auth && cargo test",
        "cd D:/code/example-project.worktrees/menu && git log --oneline -3",
        "sleep 30",
    ] {
        assert_eq!(thor.bash(command), None, "{command}");
    }
    assert_eq!(
        thor.write("D:\\code\\example-project.worktrees\\auth\\a.ts"),
        None
    );
}

#[test]
fn a_look_at_another_worktree_is_no_work_there() {
    let mut thor = Session::new();
    assert_eq!(
        thor.hear(
            json!({ "tool_name": "Read", "tool_input": { "file_path": format!("{AUTH}/a.ts") } })
        ),
        None
    );
    assert_eq!(thor.bash(&format!("git -C {AUTH} log --oneline -3")), None);
    assert_eq!(thor.write(&format!("{PROJECT}/a.ts")), Some(PROJECT.into()));
    // At work in the project, it takes a second look or a commit there to leave it.
    assert_eq!(thor.bash(&format!("cd {AUTH} && git merge main")), None);
    assert_eq!(thor.bash("git commit -qm fix"), None);
    assert_eq!(thor.bash(&format!("cd {AUTH} && git log -1")), None);
    assert_eq!(thor.bash(&format!("cd {AUTH} && git diff main")), None);
    assert_eq!(thor.bash(&format!("cd {MENU} && git diff main")), None);
}

#[test]
fn a_reviewer_that_only_reads_there_is_shown_there() {
    let mut thor = Session::new();
    assert_eq!(thor.bash(&format!("cd {AUTH} && git diff main")), None);
    assert_eq!(
        thor.bash(&format!("cd {AUTH}/src && cat a.ts")),
        Some(AUTH.into())
    );
}

#[test]
fn it_goes_back_when_its_work_does() {
    let mut thor = Session::new();
    thor.write(&format!("{AUTH}/a.ts"));
    // One merge in the project, then work in its worktree again: it never left.
    assert_eq!(thor.bash("git merge --ff-only fix/auth"), None);
    assert_eq!(thor.write(&format!("{AUTH}/b.ts")), None);
    assert_eq!(thor.bash("git merge --ff-only fix/auth"), None);
    assert_eq!(thor.bash("git status --short"), Some(PROJECT.into()));
    // Notes are written in the project by agents at work anywhere.
    assert_eq!(thor.write(&format!("{AUTH}/a.ts")), None);
    assert_eq!(thor.write(&format!("{AUTH}/a.ts")), Some(AUTH.into()));
    assert_eq!(
        thor.write(&format!("{PROJECT}/.dummyplane/notes/a.md")),
        None
    );
    assert_eq!(
        thor.write(&format!("{PROJECT}/.dummyplane/notes/b.md")),
        None
    );
}

#[test]
fn a_call_that_works_in_both_leaves_it_where_it_is() {
    let mut thor = Session::new();
    thor.write(&format!("{AUTH}/a.ts"));
    for _ in 0..4 {
        assert_eq!(
            thor.bash(&format!(
                "cd {AUTH} && git commit -qm a; cd ../menu && git commit -qm b"
            )),
            None
        );
    }
}

#[test]
fn a_shell_that_stays_in_a_worktree_it_entered_is_followed_at_once() {
    let inside = format!("{PROJECT}/.claude/worktrees/auth");
    let at = |cwd: &str, tool: &str| json!({ "tool_name": tool, "cwd": cwd, "tool_input": {} });
    let look = |folder: &str| {
        let root = if folder.starts_with(&inside) {
            &inside
        } else {
            PROJECT
        };
        Some(Checkout {
            root: root.to_string(),
            common: format!("{PROJECT}/.git"),
        })
    };
    let mut places = Workplaces::default();
    let mut hear = |body: Value| {
        let call = call_in(&body, Some(PROJECT), false, true).unwrap();
        places.hear("thor", call.find_with(look))
    };
    assert_eq!(hear(at(PROJECT, "Read")), None);
    assert_eq!(
        hear(at(&format!("{inside}/src"), "EnterWorktree")),
        Some(inside.clone())
    );
    assert_eq!(hear(at(&inside, "Read")), None);
    assert_eq!(hear(at(PROJECT, "ExitWorktree")), Some(PROJECT.into()));
}

#[test]
fn a_call_heard_before_and_after_it_ran_counts_once() {
    let mut thor = Session::new();
    thor.write(&format!("{PROJECT}/a.ts"));
    let call = json!({
        "tool_name": "Bash", "tool_use_id": "toolu_one",
        "tool_input": { "command": format!("cd {AUTH} && cargo test") },
    });
    assert_eq!(thor.hear(call.clone()), None);
    assert_eq!(thor.hear(call), None);
}

/// The same worktree under another case is no other place, where the disk takes both.
#[cfg(windows)]
#[test]
fn a_worktree_written_in_another_case_is_the_same() {
    let mut thor = Session::new();
    assert_eq!(thor.write(&format!("{AUTH}/a.ts")), Some(AUTH.into()));
    let upper = AUTH.to_uppercase();
    let look = |folder: &str| {
        within(folder, AUTH, true).then(|| Checkout {
            root: folder[..AUTH.len()].to_string(),
            common: format!("{}/.GIT", PROJECT.to_uppercase()),
        })
    };
    for at in 0..4 {
        let body = json!({
            "tool_name": "Write", "tool_use_id": format!("toolu_upper_{at}"), "session_id": "s1",
            "cwd": PROJECT, "tool_input": { "file_path": format!("{upper}/a.ts") },
        });
        let call = call_in(&body, Some(PROJECT), false, true).unwrap();
        let found = call.find_with(|folder| look(folder).or_else(|| checkouts(folder)));
        assert_eq!(found.votes.len(), 1);
        assert_eq!(thor.places.hear("thor", found), None);
    }
}

#[test]
fn another_conversation_starts_over_but_a_chat_has_only_one() {
    let mut thor = Session::new();
    assert_eq!(thor.write(&format!("{AUTH}/a.ts")), Some(AUTH.into()));
    thor.id = "s2";
    assert_eq!(thor.write(&format!("{AUTH}/a.ts")), Some(AUTH.into()));
    let mut chat = Session {
        chat: true,
        ..Session::new()
    };
    assert_eq!(chat.write(&format!("{AUTH}/a.ts")), Some(AUTH.into()));
    chat.id = "s2";
    assert_eq!(chat.write(&format!("{AUTH}/a.ts")), None);
}

#[test]
fn another_repository_is_none_of_its_places_but_one_inside_its_project_is() {
    let mut thor = Session::new();
    assert_eq!(thor.bash("cd D:/temp/trial && git commit -qm x"), None);
    assert_eq!(thor.bash("cd D:/temp/trial && git commit -qm x"), None);
    assert_eq!(
        thor.bash("cd api && pnpm test"),
        Some(format!("{PROJECT}/api"))
    );
}

#[test]
fn a_built_in_sub_agent_s_calls_are_not_its_agent_s() {
    let body = json!({
        "tool_name": "Write", "cwd": PROJECT, "agent_id": "a1",
        "tool_input": { "file_path": format!("{AUTH}/a.ts") },
    });
    assert_eq!(call_in(&body, Some(PROJECT), false, true), None);
}

/// On the disk, with git's own files: a worktree, and a folder in it that is not there yet.
#[test]
fn a_checkout_is_read_from_its_git_folder_or_file() {
    let dir = tempfile::tempdir().unwrap();
    let text = |path: &Path| place(None, path.to_str().unwrap(), cfg!(windows)).unwrap();
    let main = dir.path().join("example-project");
    let tree = dir.path().join("example-project.worktrees").join("auth");
    std::fs::create_dir_all(main.join(".git").join("worktrees").join("auth")).unwrap();
    std::fs::create_dir_all(&tree).unwrap();
    let record = text(&main.join(".git").join("worktrees").join("auth"));
    std::fs::write(tree.join(".git"), format!("gitdir: {record}\n")).unwrap();
    let common = text(&main.join(".git"));
    assert_eq!(
        checkout_of(&text(&main.join("src").join("new"))),
        Some(Checkout {
            root: text(&main),
            common: common.clone()
        })
    );
    assert_eq!(
        checkout_of(&text(&tree.join("src").join("new"))),
        Some(Checkout {
            root: text(&tree),
            common
        })
    );
    let module = main.join("api");
    std::fs::create_dir_all(&module).unwrap();
    std::fs::write(module.join(".git"), "gitdir: ../.git/modules/api\n").unwrap();
    assert_eq!(
        checkout_of(&text(&module)).unwrap().common,
        text(&main.join(".git").join("modules").join("api"))
    );
}

#[test]
fn paths_are_written_one_way() {
    let on_windows = |base, path| place(base, path, true);
    assert_eq!(
        on_windows(None, "d:\\a\\.\\b\\..\\c\\").as_deref(),
        Some("D:/a/c")
    );
    assert_eq!(on_windows(None, "/d/a").as_deref(), Some("D:/a"));
    assert_eq!(
        on_windows(Some("D:/a"), "../../../b").as_deref(),
        Some("D:/b")
    );
    for lost in ["D:a", "/usr/bin", "~/a", "$W/a", "a/*", ""] {
        assert_eq!(on_windows(None, lost), None, "{lost}");
    }
    assert_eq!(on_windows(None, "a"), None);
    assert_eq!(
        place(None, "/home/a/../b", false).as_deref(),
        Some("/home/b")
    );
    assert_eq!(place(Some("/"), "a", false).as_deref(), Some("/a"));
}

use std::path::{Path, PathBuf};

use tempfile::TempDir;

use super::*;

fn skill_in(project: &Path, folder: &str, name: &str, text: &str) {
    let dir = project.join(folder).join(name);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(SKILL_FILE), text).unwrap();
}

fn saved(outcome: WriteOutcome) -> String {
    match outcome {
        WriteOutcome::Saved { version } => version,
        other => panic!("not saved: {other:?}"),
    }
}

#[test]
fn names_follow_the_agent_skills_format_for_dummyplane_s_own_folder() {
    for good in ["release-notes", "a", "x1", "deploy-2-prod"] {
        assert!(is_valid_name(good), "{good}");
    }
    for bad in [
        "",
        "Release",
        "-a",
        "a-",
        "a--b",
        "a_b",
        "a b",
        "a/b",
        "..",
        "con",
        &"a".repeat(65),
    ] {
        assert!(!is_valid_name(bad), "{bad}");
    }
    // Another tool's folder is read as it is named.
    assert!(name_fits(Source::Claude, "Design_Taste"));
    assert!(!name_fits(Source::Dummyplane, "Design_Taste"));
    assert!(!name_fits(Source::Claude, ".hidden"));
    assert!(!name_fits(Source::Claude, "a/b"));
}

#[test]
fn front_matter_is_read_plain_quoted_and_folded() {
    let (name, description, body) =
        parse("---\nname: deploy\ndescription: Ship it: carefully # note\n---\n\nStep one.\n");
    assert_eq!(name.as_deref(), Some("deploy"));
    assert_eq!(description.as_deref(), Some("Ship it: carefully"));
    assert_eq!(body, "Step one.\n");

    let (_, description, _) =
        parse("---\r\nname: x\r\ndescription: \"Say \\\"hi\\\"\"\r\n---\r\nBody");
    assert_eq!(description.as_deref(), Some("Say \"hi\""));

    let (_, description, _) =
        parse("---\nname: x\ndescription: >\n  Folded over\n  two lines.\nlicense: MIT\n---\nBody");
    assert_eq!(description.as_deref(), Some("Folded over two lines."));

    let (_, description, _) = parse("---\ndescription: 'It''s here'\n---\n");
    assert_eq!(description.as_deref(), Some("It's here"));

    // No front matter, or one never closed: all body.
    assert_eq!(parse("Just text").2, "Just text");
    assert_eq!(parse("---\nname: x\n").0, None);
}

#[test]
fn a_written_skill_reads_back_the_same() {
    for description in [
        "Write release notes from the git log.",
        "Use when: the user asks",
        "- starts with a dash",
        "Ends # with a hash",
    ] {
        let text = skill_text("notes", description, "\n\nDo it.\n\n");
        let (name, read, body) = parse(&text);
        assert_eq!(name.as_deref(), Some("notes"));
        assert_eq!(read.as_deref(), Some(description), "{text}");
        assert_eq!(body, "Do it.\n");
    }
    // A description is one line.
    let text = skill_text("x", "One\nand  two", "b");
    assert!(text.contains("description: One and two\n"), "{text}");
}

#[test]
fn dummyplane_s_skills_are_written_version_checked_and_deleted() {
    let project = TempDir::new().unwrap();
    let p = project.path();
    let version = saved(
        write(
            p,
            "release-notes",
            "Write the notes.",
            "Read git log.",
            None,
        )
        .unwrap(),
    );
    let file = p.join(".dummyplane/skills/release-notes/SKILL.md");
    assert!(file.is_file());

    // A new skill never overwrites one of that name.
    assert!(matches!(
        write(p, "release-notes", "Other.", "x", None).unwrap(),
        WriteOutcome::Conflict { disk: Some(_) }
    ));
    // An edit against what was read.
    let opened = read(p, Source::Dummyplane, "release-notes").unwrap();
    assert_eq!(opened.version, version);
    assert_eq!(opened.skill.description, "Write the notes.");
    assert_eq!(opened.body, "Read git log.\n");
    let version = saved(
        write(
            p,
            "release-notes",
            "Write them well.",
            "New body.",
            Some(&opened.version),
        )
        .unwrap(),
    );
    assert!(matches!(
        write(p, "release-notes", "Stale.", "x", Some(&opened.version)).unwrap(),
        WriteOutcome::Conflict { .. }
    ));

    // Refused: a bad name, an empty or long description.
    assert!(write(p, "Bad Name", "d", "b", None).is_err());
    assert!(write(p, "ok", "  ", "b", None).is_err());
    assert!(write(p, "ok", &"d".repeat(1025), "b", None).is_err());
    assert!(write(p, "ok", "d", &"b".repeat(300 * 1024), None).is_err());

    // A delete against a stale version does nothing.
    assert_eq!(
        delete(p, "release-notes", &opened.version).unwrap(),
        DeleteOutcome::Conflict {
            disk: Some(version.clone())
        }
    );
    std::fs::write(file.with_file_name("helper.sh"), "echo").unwrap();
    assert!(matches!(
        delete(p, "release-notes", &version).unwrap(),
        DeleteOutcome::Deleted { .. }
    ));
    assert!(!p.join(".dummyplane/skills/release-notes").exists());
    // Never anywhere but dummyPlane's own folder.
    assert!(delete(p, "../notes", &version).is_err());
}

#[test]
fn every_folder_is_listed_dummyplane_s_first() {
    let project = TempDir::new().unwrap();
    let p = project.path();
    skill_in(
        p,
        ".dummyplane/skills",
        "deploy",
        "---\nname: deploy\ndescription: Ship.\n---\nGo.",
    );
    skill_in(
        p,
        ".claude/skills",
        "Design_Taste",
        "---\ndescription: Taste.\n---\nB",
    );
    skill_in(p, ".agents/skills", "shared", "No front matter.");
    skill_in(
        p,
        ".codex/skills",
        "codex-only",
        "---\ndescription: C.\n---\n",
    );
    std::fs::write(p.join(".claude/skills/Design_Taste/ref.md"), "r").unwrap();
    // Left out: a folder without SKILL.md, a refused name in dummyPlane's folder; not counted: a file, a hidden folder.
    std::fs::create_dir_all(p.join(".claude/skills/empty")).unwrap();
    skill_in(p, ".dummyplane/skills", "Bad_Name", "x");
    std::fs::write(p.join(".claude/skills/README.md"), "x").unwrap();
    std::fs::create_dir_all(p.join(".agents/skills/.system")).unwrap();

    let all = list(p);
    let seen: Vec<(Source, &str, &str, u32)> = all
        .skills
        .iter()
        .map(|s| {
            (
                s.source,
                s.name.as_str(),
                s.description.as_str(),
                s.extra_files,
            )
        })
        .collect();
    assert_eq!(
        seen,
        vec![
            (Source::Dummyplane, "deploy", "Ship.", 0),
            (Source::Agents, "shared", "", 0),
            (Source::Claude, "Design_Taste", "Taste.", 1),
            (Source::Codex, "codex-only", "C.", 0),
        ]
    );
    assert_eq!(all.skipped, 2);
    assert_eq!(
        read(p, Source::Claude, "Design_Taste").unwrap().files,
        vec!["ref.md".to_string()]
    );
    assert!(read(p, Source::Claude, "missing").is_err());
    assert!(read(p, Source::Claude, "../.dummyplane/skills/deploy").is_err());
}

#[test]
fn a_copy_takes_the_whole_folder_and_never_overwrites() {
    let project = TempDir::new().unwrap();
    let p = project.path();
    skill_in(
        p,
        ".claude/skills",
        "review",
        "---\nname: review\ndescription: R.\n---\nB",
    );
    std::fs::create_dir_all(p.join(".claude/skills/review/scripts/.git")).unwrap();
    std::fs::write(p.join(".claude/skills/review/scripts/run.sh"), "echo").unwrap();
    std::fs::write(p.join(".claude/skills/review/scripts/.git/HEAD"), "x").unwrap();

    assert_eq!(
        copy(p, "review", Source::Claude, Source::Dummyplane).unwrap(),
        CopyOutcome::Copied { files: 2 }
    );
    let copied = p.join(".dummyplane/skills/review");
    assert!(copied.join("scripts/run.sh").is_file());
    assert!(!copied.join("scripts/.git").exists());
    assert_eq!(
        copy(p, "review", Source::Claude, Source::Dummyplane).unwrap(),
        CopyOutcome::Exists
    );
    // Exported to the folder every other CLI reads.
    assert_eq!(
        copy(p, "review", Source::Dummyplane, Source::Agents).unwrap(),
        CopyOutcome::Copied { files: 2 }
    );
    // No temporary folder is left behind.
    let names: Vec<String> = std::fs::read_dir(p.join(".agents/skills"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names, vec!["review".to_string()]);

    // Refused: the same folder, a name dummyPlane's folder cannot hold, a folder with no SKILL.md.
    assert!(copy(p, "review", Source::Claude, Source::Claude).is_err());
    skill_in(p, ".claude/skills", "Odd_Name", "x");
    assert!(copy(p, "Odd_Name", Source::Claude, Source::Dummyplane).is_err());
    std::fs::create_dir_all(p.join(".claude/skills/hollow")).unwrap();
    assert!(copy(p, "hollow", Source::Claude, Source::Agents).is_err());
}

#[test]
fn a_session_plugin_holds_copies_of_the_skills_on_and_is_made_anew_at_each_start() {
    let project = TempDir::new().unwrap();
    let data = TempDir::new().unwrap();
    let p = project.path();
    let base = data.path().join("skills-plugin");

    // No skill: no plugin.
    assert_eq!(session_plugin(&base, "n1", p, |_| true).unwrap(), None);

    skill_in(
        p,
        ".dummyplane/skills",
        "deploy",
        "---\nname: deploy\ndescription: D.\n---\nGo.",
    );
    skill_in(
        p,
        ".dummyplane/skills",
        "review",
        "---\nname: review\ndescription: R.\n---\nLook.",
    );
    let dir = session_plugin(&base, "n1", p, |id| id != "dummyplane:review")
        .unwrap()
        .unwrap();
    assert_eq!(dir, base.join("n1"));
    let manifest: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join(".claude-plugin/plugin.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(manifest["name"], "dummyplane");
    assert!(dir.join("skills/deploy/SKILL.md").is_file());
    assert!(!dir.join("skills/review").exists());

    // Made anew: what was added beside the copies does not stay, nothing having changed.
    std::fs::create_dir_all(dir.join("hooks")).unwrap();
    std::fs::write(dir.join("hooks/hooks.json"), "{}").unwrap();
    session_plugin(&base, "n1", p, |id| id != "dummyplane:review").unwrap();
    assert!(!dir.join("hooks").exists());
    // Another set on: made again.
    session_plugin(&base, "n1", p, |_| true).unwrap();
    assert!(dir.join("skills/review/SKILL.md").is_file());
    // Everything off: the node's plugin goes.
    assert_eq!(session_plugin(&base, "n1", p, |_| false).unwrap(), None);
    assert!(!dir.exists());

    session_plugin(&base, "n2", p, |_| true).unwrap();
    clear_sessions(&base);
    assert!(!base.join("n2").exists());
}

#[test]
fn the_standing_prompt_names_each_skill_and_how_to_read_it() {
    let project = TempDir::new().unwrap();
    let p = project.path();
    assert_eq!(prompt_block(p, &BTreeSet::new()), None);
    skill_in(
        p,
        ".dummyplane/skills",
        "deploy",
        "---\nname: deploy\ndescription: Ship it.\n---\nGo.",
    );
    skill_in(p, ".dummyplane/skills", "bare", "Go.");
    let block = prompt_block(p, &BTreeSet::new()).unwrap();
    assert!(
        block.contains("read the skill whole with the skill tool"),
        "{block}"
    );
    assert!(block.contains("\n- bare\n- deploy: Ship it."), "{block}");
    assert_eq!(
        with_block("Role.", Some(&block)),
        format!("Role.\n\n{block}")
    );
    assert_eq!(with_block("Role.", None), "Role.");

    for index in 0..200 {
        skill_in(
            p,
            ".dummyplane/skills",
            &format!("skill-{index}"),
            &format!("---\ndescription: {}\n---\n", "word ".repeat(10)),
        );
    }
    let block = prompt_block(p, &BTreeSet::new()).unwrap();
    assert!(block.len() <= MAX_BLOCK_CHARS + 60, "{}", block.len());
    assert!(
        block.ends_with("more: call skills for the rest.]"),
        "{block}"
    );
}

#[test]
fn a_worktree_finds_its_main_checkout_s_skills() {
    let root = TempDir::new().unwrap();
    let main = root.path().join("main");
    std::fs::create_dir_all(main.join(".git/worktrees/w1")).unwrap();
    std::fs::create_dir_all(main.join(".dummyplane/skills")).unwrap();
    let worktree = main.join(".claude/worktrees/w1");
    std::fs::create_dir_all(worktree.join("src")).unwrap();
    std::fs::write(
        worktree.join(".git"),
        format!("gitdir: {}\n", main.join(".git/worktrees/w1").display()),
    )
    .unwrap();
    assert_eq!(project_for_cwd(&worktree.join("src")), Some(main.clone()));
    assert_eq!(project_for_cwd(&main), Some(main.clone()));
    // A repository without dummyPlane's folder: none.
    let other = root.path().join("other");
    std::fs::create_dir_all(other.join(".git")).unwrap();
    assert_eq!(project_for_cwd(&other), None);
}

#[test]
fn an_edit_keeps_the_front_matter_the_editor_does_not_show() {
    let project = TempDir::new().unwrap();
    let p = project.path();
    skill_in(
        p,
        ".dummyplane/skills",
        "review",
        "---\nname: review\ndescription: >\n  Old, over\n  two lines.\nallowed-tools:\n  - Bash(git diff *)\nlicense: MIT\n---\n\nOld body.\n",
    );
    let opened = read(p, Source::Dummyplane, "review").unwrap();
    saved(write(p, "review", "New.", "New body.", Some(&opened.version)).unwrap());
    let text = std::fs::read_to_string(p.join(".dummyplane/skills/review/SKILL.md")).unwrap();
    assert_eq!(
        text,
        "---\nname: review\ndescription: New.\nallowed-tools:\n  - Bash(git diff *)\nlicense: MIT\n---\n\nNew body.\n"
    );
}

#[test]
fn a_skill_s_folder_is_said_as_the_project_names_it() {
    let project = TempDir::new().unwrap();
    let p = project.path();
    skill_in(p, ".dummyplane/skills", "deploy", "Go.");
    let opened = read(p, Source::Dummyplane, "deploy").unwrap();
    assert_eq!(
        PathBuf::from(&opened.path),
        p.join(".dummyplane").join("skills").join("deploy")
    );
    assert!(!opened.path.starts_with(r"\\?\"), "{}", opened.path);
}

#[test]
fn a_deleted_skill_comes_back_whole_and_never_over_another() {
    let project = TempDir::new().unwrap();
    let p = project.path();
    skill_in(
        p,
        ".dummyplane/skills",
        "ship",
        "---\nname: ship\ndescription: d\n---\nbody\n",
    );
    let script = p.join(".dummyplane/skills/ship/scripts/run.sh");
    std::fs::create_dir_all(script.parent().unwrap()).unwrap();
    std::fs::write(&script, "echo").unwrap();
    let version = read(p, Source::Dummyplane, "ship").unwrap().version;
    let DeleteOutcome::Deleted { kept } = delete(p, "ship", &version).unwrap() else {
        panic!("not deleted");
    };
    assert!(list(p).skills.is_empty());
    assert!(!script.exists());

    // A skill made in its name meanwhile stays; the deleted one waits.
    skill_in(p, ".dummyplane/skills", "ship", "new");
    assert_eq!(restore(p, "ship", &kept).unwrap(), RestoreOutcome::Taken);
    assert_eq!(
        std::fs::read_to_string(p.join(".dummyplane/skills/ship/SKILL.md")).unwrap(),
        "new"
    );
    std::fs::remove_dir_all(p.join(".dummyplane/skills/ship")).unwrap();

    assert!(restore(p, "ship", "../skills").is_err());
    assert_eq!(restore(p, "ship", &kept).unwrap(), RestoreOutcome::Restored);
    assert_eq!(std::fs::read_to_string(&script).unwrap(), "echo");
    assert_eq!(
        read(p, Source::Dummyplane, "ship").unwrap().version,
        version
    );
}

#[test]
fn a_deleted_skill_is_never_git_s_to_commit() {
    let project = TempDir::new().unwrap();
    let p = project.path();
    let git = |args: &[&str]| {
        std::process::Command::new("git")
            .args(args)
            .current_dir(p)
            .output()
            .unwrap()
    };
    assert!(git(&["init", "-q"]).status.success());
    skill_in(p, ".dummyplane/skills", "ship", "body");
    let version = read(p, Source::Dummyplane, "ship").unwrap().version;
    let DeleteOutcome::Deleted { kept } = delete(p, "ship", &version).unwrap() else {
        panic!("not deleted");
    };
    let file = format!(
        ".dummyplane/deleted-skills/{}/ship/SKILL.md",
        slot_name(&kept)
    );
    assert!(p.join(&file).is_file());
    assert!(git(&["check-ignore", "-q", &file]).status.success());
    let untracked = git(&["status", "--porcelain", "--untracked-files=all"]);
    assert!(!String::from_utf8_lossy(&untracked.stdout).contains("deleted-skills"));
}

#[test]
fn what_was_kept_aside_goes_at_the_next_start_and_nothing_else() {
    let project = TempDir::new().unwrap();
    let p = project.path();
    skill_in(p, ".dummyplane/skills", "ship", "body");
    let version = read(p, Source::Dummyplane, "ship").unwrap().version;
    let DeleteOutcome::Deleted { kept } = delete(p, "ship", &version).unwrap() else {
        panic!("not deleted");
    };
    // The person's, one of before the marks, and one another copy that runs still offers to bring back.
    let another = crate::app_mark::mark_of("dev.dummyplane.engine-ui");
    let others = ["mine".into(), kept.clone(), format!("{another}_{kept}")]
        .map(|name| p.join(".dummyplane/deleted-skills").join(name));
    for other in &others {
        std::fs::create_dir_all(other.join("ship")).unwrap();
    }
    clear_deleted(p);
    assert!(restore(p, "ship", &kept).is_err());
    for other in others {
        assert!(other.join("ship").exists(), "{}", other.display());
    }
}

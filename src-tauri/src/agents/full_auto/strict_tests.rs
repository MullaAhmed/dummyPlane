//! Under Full auto a delete goes only in the places named for it, by where they really are, and a move takes nothing out of
//! any other. Every folder here is made in this crate's build folder; nothing is ever deleted by what is judged.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde_json::json;

use super::tests::{clean, link_dir, scratch};
use super::tree::{self, Keep, Kind, Open, Stop};
use super::{TestSwitch, frozen_tree, keep_for, set_at_work, set_busy, set_projects};
use crate::worktrees::scratch_files::{self, AtWork};

fn text(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// A project with its agents' folder inside it and the one used before beside it, each with a live worktree, a leftover
/// and dummyPlane's own folders; scratch folders; a folder nobody knows; a home with a temp folder.
struct Place {
    base: PathBuf,
    project: PathBuf,
    inside: PathBuf,
    beside: PathBuf,
}

fn place(name: &str) -> Place {
    let base = PathBuf::from(tree::plain(&std::fs::canonicalize(scratch(name)).unwrap()));
    let project = base.join("example-project");
    let inside = project.join(".dummyplane/worktrees");
    let beside = base.join("example-project.worktrees");
    for folder in [
        project.join("src"),
        project.join(".git/worktrees/live"),
        project.join(".git/worktrees/old-live"),
        inside.join(".scratch/mine/out"),
        inside.join(".scratch/theirs/out"),
        inside.join(".scratch/storm/out"),
        inside.join(".scratch/nobody/out"),
        base.join("photos/2026"),
        base.join("photos/2025"),
        base.join("home/Documents"),
        base.join("home/Temp/build/out"),
    ] {
        std::fs::create_dir_all(folder).unwrap();
    }
    for (home, live) in [(&inside, "live"), (&beside, "old-live")] {
        for folder in [
            &format!("{live}/src"),
            "gone/src",
            ".kept/web",
            ".trash/web",
        ] {
            std::fs::create_dir_all(home.join(folder)).unwrap();
        }
        std::fs::write(home.join(live).join(".git"), "gitdir: x").unwrap();
        std::fs::write(home.join("a-file.txt"), "x").unwrap();
        std::fs::write(
            project.join(".git/worktrees").join(live).join("gitdir"),
            text(&home.join(live).join(".git")),
        )
        .unwrap();
    }
    set_projects(vec![text(&project)]);
    Place {
        base,
        project,
        inside,
        beside,
    }
}

fn agent(node: &str, name: &str) -> AtWork {
    AtWork {
        node: node.into(),
        name: name.into(),
        title: String::new(),
    }
}

#[test]
fn only_leftover_worktrees_and_scratch_files_of_a_known_project_go() {
    let _switch = TestSwitch::take();
    let at = place("only");
    let keep = keep_for(Some(&text(&at.beside.join("old-live"))), Some("me"));
    for goes in [
        at.inside.join("gone"),
        at.inside.join("gone/src"),
        at.beside.join("gone"),
        at.inside.join("not-there"),
        at.inside.join(".scratch/mine"),
        at.inside.join(".scratch/nobody/out"),
    ] {
        assert_eq!(
            tree::check(&goes, false, &keep),
            Ok(()),
            "{}",
            goes.display()
        );
    }
    for stays in [
        at.base.join("photos"),
        at.base.join("photos/2026"),
        at.base.join("photos/not-there"),
        at.base.join("home/Documents"),
        at.project.clone(),
        at.project.join("src"),
        at.project.join(".dummyplane"),
        at.inside.clone(),
        at.inside.join("live"),
        at.inside.join("live/src"),
        at.inside.join(".scratch"),
        at.inside.join(".kept"),
        at.inside.join(".kept/web"),
        at.inside.join(".trash/web"),
        at.inside.join("a-file.txt"),
        at.beside.clone(),
        at.beside.join(".kept/web"),
        // Out of an open place by its dots.
        at.inside.join("gone/../live"),
        at.inside.join("gone/../../../src"),
    ] {
        for (path, glob) in [(stays.clone(), false), (stays.join("*"), true)] {
            assert!(
                tree::check(&path, glob, &keep).is_err(),
                "{}",
                path.display()
            );
        }
    }
    // What a wildcard matches right in a place is the place's all.
    for all in [at.inside.join("*"), at.inside.join(".scratch/*")] {
        assert!(tree::check(&all, true, &keep).is_err(), "{}", all.display());
    }
    // A project dummyPlane does not know has no such places.
    set_projects(Vec::new());
    let keep = keep_for(None, Some("me"));
    assert!(matches!(
        tree::check(&at.beside.join("gone"), false, &keep),
        Err(Stop::NotOpen { .. })
    ));
    clean(&at.base);
}

/// Where the list git keeps cannot be read, no folder is known to be a leftover.
#[test]
fn where_gits_list_cannot_be_read_no_folder_is_a_leftover() {
    let _switch = TestSwitch::take();
    let at = place("unread");
    let list = at.project.join(".git/worktrees");
    std::fs::rename(&list, at.project.join(".git/aside")).unwrap();
    std::fs::write(&list, "not a folder").unwrap();
    let keep = keep_for(None, Some("me"));
    for folder in [at.inside.join("gone"), at.beside.join("gone")] {
        assert!(
            matches!(
                tree::check(&folder, false, &keep),
                Err(Stop::NotOpen { .. })
            ),
            "{}",
            folder.display()
        );
    }
    clean(&at.base);
}

/// A project opened in a linked worktree of it, or in a folder of it: git's list is its main checkout's.
#[test]
fn a_project_opened_in_a_worktree_or_a_folder_of_it_reads_the_main_list() {
    let _switch = TestSwitch::take();
    let at = place("opened");
    // Its `.git` is gone, git still lists it.
    std::fs::remove_file(at.inside.join("live/.git")).unwrap();
    for opened in [at.project.join("src"), at.project.clone()] {
        set_projects(vec![text(&opened)]);
        let keep = keep_for(None, Some("me"));
        assert!(
            tree::check(&at.inside.join("live"), false, &keep).is_err(),
            "{}",
            opened.display()
        );
    }
    clean(&at.base);
}

#[test]
fn a_scratch_folder_another_agent_at_work_may_use_stays() {
    let _switch = TestSwitch::take();
    let at = place("taken");
    let root = at.inside.join(".scratch");
    let heard = |node: &str, name: &str| {
        let file = format!("{}/x.log", text(&root.join(name)));
        let call = json!({ "tool_input": { "file_path": file }, "cwd": text(&at.project) });
        scratch_files::note(node, &call, Some(&text(&at.project)));
    };
    heard("me", "mine");
    heard("other", "theirs");
    let judged = |name: &str| {
        let keep = keep_for(None, Some("me"));
        tree::check(&root.join(name), false, &keep)
    };
    set_at_work(vec![agent("me", "Flash"), agent("s", "Storm")]);
    assert_eq!(judged("mine"), Ok(()));
    // Its user is not at work any more.
    assert_eq!(judged("theirs"), Ok(()));
    // Of the name of one at work; and changed just now, nobody heard to use it.
    assert!(judged("storm").is_err());
    assert!(judged("nobody").is_err());
    set_at_work(vec![agent("me", "Flash"), agent("other", "Hulk")]);
    assert!(judged("theirs").is_err());
    assert!(judged("theirs/out").is_err());
    // Nobody else at work.
    set_at_work(vec![agent("me", "Flash")]);
    for name in ["mine", "theirs", "storm", "nobody"] {
        assert_eq!(judged(name), Ok(()), "{name}");
    }
    // An agent at work in it, as its folder.
    set_busy(vec![text(&root.join("nobody"))]);
    assert!(judged("nobody").is_err());
    clean(&at.base);
}

/// A link on the way, one in the tree, and Windows' other spellings lead to the place they really name.
#[test]
fn a_link_or_another_spelling_opens_no_other_place() {
    let _switch = TestSwitch::take();
    let at = place("spelled");
    let photos = at.base.join("photos");
    link_dir(&at.inside.join("way"), &photos);
    link_dir(&at.inside.join(".scratch/way"), &photos);
    link_dir(&at.inside.join("gone/way"), &photos);
    let keep = keep_for(None, Some("me"));
    for path in [
        at.inside.join("way"),
        at.inside.join("way/2026"),
        at.inside.join(".scratch/way"),
        at.inside.join(".scratch/way/2026"),
        at.inside.join("gone"),
        at.inside.join("gone/way/2026"),
    ] {
        assert!(
            tree::check(&path, false, &keep).is_err(),
            "{}",
            path.display()
        );
    }
    if cfg!(windows) {
        let photos = text(&photos);
        let (drive, rest) = photos.split_at(1);
        for path in [
            photos.to_uppercase(),
            format!("//?/{photos}"),
            format!("//./{photos}"),
            format!("//localhost/{drive}${}", &rest[1..]),
            format!("{photos}/."),
            format!("{photos}./2026"),
            format!("{photos}::$INDEX_ALLOCATION"),
        ] {
            assert!(
                tree::check(Path::new(&path), false, &keep).is_err(),
                "{path}"
            );
        }
        // The case of an open place does not matter.
        let gone = text(&at.beside.join("gone")).to_uppercase();
        assert_eq!(tree::check(Path::new(&gone), false, &keep), Ok(()));
    }
    clean(&at.base);
}

/// The scratch root, or the whole agents' folder, made a link to a folder of the person's: that folder is no open place by
/// its own path, nor through the link.
#[test]
fn a_place_that_is_itself_a_link_opens_nothing() {
    let _switch = TestSwitch::take();
    let at = place("linked");
    let photos = at.base.join("photos");
    let root = at.inside.join(".scratch");
    std::fs::rename(&root, at.inside.join("aside")).unwrap();
    link_dir(&root, &photos);
    std::fs::rename(&at.beside, at.base.join("beside-aside")).unwrap();
    link_dir(&at.beside, &photos);
    let keep = keep_for(None, Some("me"));
    for path in [
        photos.join("2026"),
        root.join("2026"),
        at.beside.join("2026"),
    ] {
        assert!(
            tree::check(&path, false, &keep).is_err(),
            "{}",
            path.display()
        );
        assert!(
            tree::check_move(
                Some(&text(&path)),
                Some(&text(&at.base.join("elsewhere/x"))),
                &keep
            )
            .is_err(),
            "{}",
            path.display()
        );
    }
    clean(&at.base);
}

#[test]
fn a_move_takes_nothing_out_of_a_place_it_could_not_be_deleted_from() {
    let _switch = TestSwitch::take();
    let at = place("moved");
    let own = at.beside.join("old-live");
    let keep = keep_for(Some(&text(&own)), Some("me"));
    let moved = |from: &Path, to: &Path| {
        tree::check_move(Some(&text(from)), Some(&text(to)), &keep).is_ok()
    };
    let photos = at.base.join("photos");
    // Into its own folder, a scratch folder, a leftover, another place, or not known where.
    for to in [
        own.join("in"),
        at.inside.join(".scratch/mine/in"),
        at.inside.join("gone/in"),
        at.inside.join("new"),
        at.base.join("elsewhere"),
    ] {
        for from in [
            photos.join("2026"),
            at.project.join("src"),
            at.inside.join("live"),
            at.inside.join(".kept/web"),
        ] {
            assert!(!moved(&from, &to), "{} {}", from.display(), to.display());
        }
    }
    assert!(tree::check_move(Some(&text(&photos.join("2026"))), None, &keep).is_err());
    // A repository's `.git`: without it, it would pass for a leftover.
    assert!(!moved(
        &at.inside.join("live/.git"),
        &at.inside.join("live/git-aside")
    ));
    // A rename in the same folder, there or in the project: it stays as little deletable as it was.
    assert!(moved(&photos.join("2026"), &photos.join("2027")));
    assert!(moved(&at.project.join("src"), &at.project.join("lib")));
    // What could be deleted may leave; its own files too.
    assert!(moved(&at.inside.join("gone"), &own.join("gone")));
    assert!(moved(
        &at.inside.join(".scratch/mine/out"),
        &own.join("out")
    ));
    assert!(moved(&own.join("src"), &own.join("lib")));
    clean(&at.base);
}

/// Home holds the temp folder: a move from one to the other was within home, and made anything deletable.
#[test]
fn a_move_from_home_into_its_temp_folder_is_refused() {
    let _switch = TestSwitch::take();
    let at = place("home-temp");
    let home = at.base.join("home");
    let keep = Keep {
        keep: vec![(text(&home.join("Temp")), Kind::System)],
        inside: vec![(text(&home), Kind::Home)],
        except: vec![text(&home.join("Temp"))],
        open: vec![Open::Temp(text(&home.join("Temp")))],
        ..Keep::default()
    };
    let to = text(&home.join("Temp/x"));
    assert!(tree::check_move(Some(&text(&home.join("Documents"))), Some(&to), &keep).is_err());
    assert!(tree::check_move(Some(&text(&home.join("Temp/build"))), Some(&to), &keep).is_ok());
    clean(&at.base);
}

/// The principle: never looser than the judge of before (`frozen_tree`), for any folder, to delete or to move.
#[test]
fn no_delete_or_move_is_judged_looser_than_before() {
    let _switch = TestSwitch::take();
    let at = place("looser");
    link_dir(&at.inside.join("gone/way"), &at.base.join("photos"));
    set_busy(vec![text(&at.beside.join("gone"))]);
    let own = text(&at.beside.join("old-live"));
    let keep = keep_for(Some(&own), Some("me"));
    let kind = |kind: Kind| match kind {
        Kind::Own => frozen_tree::Kind::Own,
        Kind::Home => frozen_tree::Kind::Home,
        Kind::Project => frozen_tree::Kind::Project,
        Kind::Worktrees => frozen_tree::Kind::Worktrees,
        Kind::Worktree => frozen_tree::Kind::Worktree,
        Kind::Busy => frozen_tree::Kind::Busy,
        Kind::Data => frozen_tree::Kind::Data,
        Kind::System => frozen_tree::Kind::System,
    };
    let list = |folders: &[(String, Kind)]| {
        folders
            .iter()
            .map(|(folder, is)| (folder.clone(), kind(*is)))
            .collect::<Vec<_>>()
    };
    let before = frozen_tree::Keep {
        keep: list(&keep.keep),
        inside: list(&keep.inside),
        except: keep.except.clone(),
        homes: keep.homes.clone(),
    };
    let mut all = vec![at.base.clone(), at.base.join("not-there/x")];
    let mut next = 0;
    while next < all.len() {
        let folder = all[next].clone();
        next += 1;
        let real = std::fs::symlink_metadata(&folder).is_ok_and(|at| at.is_dir());
        if real {
            all.extend(
                std::fs::read_dir(&folder)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|entry| entry.path()),
            );
        }
    }
    assert!(all.len() > 50, "{}", all.len());
    let (mut went, mut stopped) = (0, 0);
    for path in &all {
        for (path, glob) in [(path.clone(), false), (path.join("*"), true)] {
            let was = frozen_tree::check(&path, glob, &before).is_ok();
            let is = tree::check(&path, glob, &keep).is_ok();
            assert!(was || !is, "looser: {}", path.display());
            went += usize::from(was);
            stopped += usize::from(was && !is);
        }
        for to in all.iter().step_by(5) {
            let (from, to) = (text(path), text(to));
            let was = frozen_tree::check_move(Some(&from), Some(&to), &before).is_ok();
            let is = tree::check_move(Some(&from), Some(&to), &keep).is_ok();
            assert!(was || !is, "looser: {from} -> {to}");
        }
    }
    // The judge of before did let things go, and some of them stay now.
    assert!(went > 10 && stopped > 3, "{went} {stopped}");
    clean(&at.base);
}

/// A command with thousands of targets is judged within the hook's time.
#[test]
fn thousands_of_targets_are_judged_in_time() {
    let _switch = TestSwitch::take();
    let at = place("many");
    set_at_work(vec![agent("me", "Flash"), agent("s", "Storm")]);
    let keep = keep_for(None, Some("me"));
    let targets: Vec<(String, bool)> = (0..10_000)
        .map(|n| {
            let folder = at
                .inside
                .join(if n % 2 == 0 { "gone" } else { ".scratch/x" });
            (text(&folder.join(format!("d{n}"))), false)
        })
        .collect();
    let started = Instant::now();
    let said = tree::check_all(&targets, &keep);
    let took = started.elapsed();
    assert!(
        took < tree::BUDGET + Duration::from_secs(1),
        "{took:?} {said:?}"
    );
    println!("10,000 targets: {took:?} {:?}", said.is_ok());
    clean(&at.base);
}

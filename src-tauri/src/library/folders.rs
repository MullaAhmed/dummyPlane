//! The folders of a project in which something waits for the user: its own, its worktrees, and those its agents run in.
//! What a start in one of them went without is found and approved there (`waiting`), not in the project's folder alone.
//! Looking changes nothing.

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;

use super::approvals::Approvals;
use super::looks;
use super::waiting::{self, Waiting};
use crate::db::Db;
use crate::error::AppResult;
use crate::worktrees::safe::{listed_worktrees, native};

/// How many folders are looked at side by side: a look waits for git.
const AT_ONCE: usize = 4;

/// An agent of the project, and a folder it runs in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Run {
    pub node: String,
    pub name: String,
    pub folder: PathBuf,
}

/// An agent that runs in a folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Runner {
    pub node: String,
    pub name: String,
}

/// A folder in which something waits.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FolderWaits {
    pub folder: String,
    /// The project's own folder.
    pub own: bool,
    /// How many things wait there.
    pub waits: usize,
    /// Of those, the ones the user started without: not asked about again, and waiting all the same.
    pub declined: usize,
    pub agents: Vec<Runner>,
}

/// Where the agents of a saved node run: a terminal's or a chat's folder, a Fleet's and its members'.
fn runs_of(node: &str, payload: &str) -> Vec<Run> {
    let Ok(payload) = serde_json::from_str::<Value>(payload) else {
        return Vec::new();
    };
    let run = |node: &str, named: &Value, folder: &Value| {
        let name = ["name", "title"]
            .iter()
            .find_map(|key| named[key].as_str().filter(|name| !name.is_empty()))
            .unwrap_or("an agent");
        folder
            .as_str()
            .filter(|folder| !folder.is_empty())
            .map(|folder| Run {
                node: node.to_string(),
                name: name.to_string(),
                folder: PathBuf::from(folder),
            })
    };
    let mission = &payload["mission"];
    let mut runs: Vec<Run> = [
        &payload["cwd"],
        &payload["session"]["cwd"],
        &mission["worktree"],
    ]
    .into_iter()
    .filter_map(|folder| run(node, &payload, folder))
    .collect();
    for member in mission["members"].as_array().into_iter().flatten() {
        let id = member["nodeId"].as_str().unwrap_or(node);
        runs.extend(run(id, member, &member["worktree"]));
    }
    runs
}

/// Where the agents of every workspace of the project run, as the app last saved them.
pub fn saved_runs(conn: &Connection, project_id: &str) -> AppResult<Vec<Run>> {
    let mut statement = conn.prepare(
        "SELECT n.id, n.payload_json FROM nodes n JOIN workspaces w ON w.id = n.workspace_id
         WHERE w.project_id = ?1 ORDER BY n.id",
    )?;
    let mut runs = Vec::new();
    for row in statement.query_map([project_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })? {
        let (node, payload) = row?;
        runs.extend(runs_of(&node, &payload));
    }
    Ok(runs)
}

/// One folder to look at.
struct Place {
    folder: PathBuf,
    /// The folder as it really is: two ways of writing it are one place.
    real: PathBuf,
    agents: Vec<Runner>,
}

/// The project's own folder first, then its worktrees, then the others its agents run in: each once, with who runs
/// there. One that is not there is left out.
fn places(project: &Path, worktrees: &[PathBuf], runs: &[Run]) -> Vec<Place> {
    let mut places: Vec<Place> = Vec::new();
    let others = std::iter::once(project)
        .chain(worktrees.iter().map(PathBuf::as_path))
        .map(|folder| (folder, None));
    let run = runs.iter().map(|run| (run.folder.as_path(), Some(run)));
    for (folder, run) in others.chain(run) {
        let Ok(real) = std::fs::canonicalize(folder) else {
            continue;
        };
        let at = places
            .iter()
            .position(|place| place.real == real)
            .unwrap_or_else(|| {
                places.push(Place {
                    folder: folder.to_path_buf(),
                    real,
                    agents: Vec::new(),
                });
                places.len() - 1
            });
        if let Some(run) = run {
            let runner = Runner {
                node: run.node.clone(),
                name: run.name.clone(),
            };
            if !places[at].agents.contains(&runner) {
                places[at].agents.push(runner);
            }
        }
    }
    places
}

/// The folders in which something waits, the project's own first.
pub fn waiting_in(
    approvals: &Approvals,
    db: &Db,
    project_id: &str,
    project: &Path,
    runs: &[Run],
) -> Vec<FolderWaits> {
    // A project that is no repository has no worktree.
    let worktrees: Vec<PathBuf> = listed_worktrees(project)
        .unwrap_or_default()
        .into_iter()
        .filter(|worktree| !worktree.prunable)
        .map(|worktree| native(&worktree.path))
        .collect();
    let places = places(project, &worktrees, runs);
    let own = std::fs::canonicalize(project).ok();
    // A list on screen: its looks give way to those of a start (`looks`).
    let look = |folder: &Path| -> Waiting {
        looks::in_background(|| waiting::look(approvals, db, project_id, project, folder, None).0)
    };
    let mut found = Vec::new();
    for some in places.chunks(AT_ONCE) {
        std::thread::scope(|scope| {
            let looks: Vec<_> = some
                .iter()
                .map(|place| (place, scope.spawn(|| look(&place.folder))))
                .collect();
            for (place, looked) in looks {
                let Ok(waiting) = looked.join() else {
                    log::error!("{} could not be looked at", place.folder.display());
                    continue;
                };
                if waiting.waits.is_empty() {
                    continue;
                }
                found.push(FolderWaits {
                    folder: place.folder.to_string_lossy().into_owned(),
                    own: Some(&place.real) == own.as_ref(),
                    waits: waiting.waits.len(),
                    declined: waiting.waits.iter().filter(|one| one.declined).count(),
                    agents: place.agents.clone(),
                });
            }
        });
    }
    found
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::approval_tests::{P, Pc, hook, put};
    use super::*;

    #[test]
    fn a_node_runs_in_its_folder_and_a_fleet_where_its_members_do() {
        let terminal = r#"{"name":"Loki","cwd":"D:/a"}"#;
        let fleet = r#"{"name":"Fleet","session":{"cwd":"D:/b"},
            "mission":{"worktree":"D:/c","members":[{"nodeId":"m1","name":"Thor","worktree":"D:/d"}]}}"#;
        let told = |runs: Vec<Run>| -> Vec<String> {
            runs.iter()
                .map(|run| format!("{} {} {}", run.node, run.name, run.folder.display()))
                .collect()
        };
        assert_eq!(told(runs_of("t", terminal)), ["t Loki D:/a"]);
        assert_eq!(
            told(runs_of("f", fleet)),
            ["f Fleet D:/b", "f Fleet D:/c", "m1 Thor D:/d"]
        );
        assert_eq!(runs_of("n", r#"{"text":"a note"}"#), []);
        assert_eq!(runs_of("n", "not json"), []);
    }

    #[test]
    fn what_waits_in_a_worktree_is_found_with_who_runs_there() {
        let pc = Pc::new();
        pc.put("README.md", "x");
        pc.commit("start");
        let tree = pc.worktree();
        // Only the worktree has a hook nobody approved.
        let settings = json!({ "hooks": { "Stop": [hook("echo waits")] } }).to_string();
        put(&tree, ".claude/settings.json", &settings);
        let run = |node: &str, name: &str, folder: &Path| Run {
            node: node.into(),
            name: name.into(),
            folder: folder.to_path_buf(),
        };
        let runs = [
            run("a", "Loki", &tree),
            run("b", "Thor", &pc.project),
            run("gone", "Vili", &pc.base.join("not-there")),
        ];
        let found = waiting_in(&pc.approvals, &pc.db, P, &pc.project, &runs);
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(dunce::canonicalize(&found[0].folder).unwrap(), tree);
        assert!(!found[0].own);
        assert_eq!((found[0].waits, found[0].declined), (1, 0));
        let loki = Runner {
            node: "a".into(),
            name: "Loki".into(),
        };
        assert_eq!(found[0].agents, [loki]);
    }
}

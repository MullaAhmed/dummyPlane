//! The models a CLI offers, read from the CLI itself so that the choice a person makes in dummyPlane is a name that CLI
//! knows (`modelList` in `src/agents/capabilities.json`). Codex prints its catalog as JSON (`codex debug models`,
//! 0.175.0: offline, with the reasoning levels each model takes). Claude's names are built in the interface
//! (`src/mission/router.ts`); Gemini's (`--list-models`) and Grok Build's (`grok models`) answers are not known yet, so
//! those two take a model typed by name, which the launch checks (`checked_model`).

use std::path::Path;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::agents::extras;

/// The reasoning levels dummyPlane sends (`Effort`), Codex's `ultra` among them: it hands the task to Codex's own
/// sub-agents, which a Fleet's or a Manager's session turns off (`codex_profile::OWN_AGENTS_OFF`) and an agent's does not.
const EFFORTS: [&str; 6] = ["low", "medium", "high", "xhigh", "max", "ultra"];

/// How long a catalog read is kept: it changes with a Codex update, not within a session.
const CATALOG_WARM: Duration = Duration::from_secs(600);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelChoice {
    /// What `-m` takes.
    pub id: String,
    pub label: String,
    /// The reasoning levels it takes, in its order; none when it takes no choice.
    pub efforts: Vec<String>,
    /// The level it uses when none is chosen.
    pub default_effort: Option<String>,
}

/// The models of Codex's catalog that its own list shows (a hidden one is internal: an auto reviewer, a preview).
pub fn codex_models(catalog: &str) -> Result<Vec<ModelChoice>, String> {
    let json: Value = serde_json::from_str(catalog)
        .map_err(|err| format!("Codex's model catalog is not JSON: {err}"))?;
    let models = json["models"]
        .as_array()
        .ok_or("Codex's model catalog has no models")?;
    let mut choices: Vec<(i64, ModelChoice)> = models
        .iter()
        .filter(|model| model["visibility"].as_str() == Some("list"))
        .filter_map(|model| {
            let id = model["slug"].as_str().filter(|id| !id.is_empty())?;
            let efforts: Vec<String> = model["supported_reasoning_levels"]
                .as_array()
                .map(|levels| {
                    levels
                        .iter()
                        .filter_map(|level| level["effort"].as_str())
                        .filter(|effort| EFFORTS.contains(effort))
                        .map(String::from)
                        .collect()
                })
                .unwrap_or_default();
            let default_effort = model["default_reasoning_level"]
                .as_str()
                .filter(|effort| efforts.iter().any(|known| known == effort))
                .map(String::from);
            Some((
                model["priority"].as_i64().unwrap_or(i64::MAX),
                ModelChoice {
                    id: id.to_string(),
                    label: model["display_name"].as_str().unwrap_or(id).to_string(),
                    efforts,
                    default_effort,
                },
            ))
        })
        .collect();
    // Its own order: the first is the one it recommends.
    choices.sort_by_key(|(priority, _)| *priority);
    Ok(choices.into_iter().map(|(_, choice)| choice).collect())
}

/// The models the person's proxy lists (`model_proxy`), as choices: the ones the tool's own `catalog` knows as it describes
/// them, in its order, then the others by their names, with no reasoning level known.
pub fn on_proxy(names: &[String], catalog: Vec<ModelChoice>) -> Vec<ModelChoice> {
    let mut choices: Vec<ModelChoice> = catalog
        .into_iter()
        .filter(|known| names.contains(&known.id))
        .collect();
    for name in names {
        if !choices.iter().any(|choice| choice.id == *name) {
            choices.push(ModelChoice {
                id: name.clone(),
                label: name.clone(),
                efforts: Vec::new(),
                default_effort: None,
            });
        }
    }
    choices
}

/// What Codex offers, read in `cwd` (kept for a while).
pub fn codex_catalog(codex: &Path, cwd: &Path) -> Result<Vec<ModelChoice>, String> {
    let text = extras::run_cached_within(
        codex,
        &["debug", "models"],
        cwd,
        CATALOG_WARM,
        Duration::from_secs(30),
    )
    .map_err(|err| format!("Codex's models could not be listed: {err}"))?;
    codex_models(&text)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The shape of `codex debug models` on 0.175.0, cut to what is read: a listed model with every level, one that
    /// stops at max, a hidden one, and one whose level is a name dummyPlane does not send.
    const CATALOG: &str = r#"{"models":[
      {"slug":"gpt-6-luna","display_name":"GPT-6-Luna","default_reasoning_level":"medium","priority":3,"visibility":"list",
       "supported_reasoning_levels":[{"effort":"low"},{"effort":"medium"},{"effort":"high"},{"effort":"xhigh"},{"effort":"max"}]},
      {"slug":"gpt-6.2-sol","display_name":"GPT-6.2-Sol","default_reasoning_level":"low","priority":1,"visibility":"list",
       "supported_reasoning_levels":[{"effort":"low"},{"effort":"medium"},{"effort":"high"},{"effort":"xhigh"},{"effort":"max"},{"effort":"ultra"}]},
      {"slug":"codex-auto-review","display_name":"Codex Auto Review","default_reasoning_level":"medium","priority":99,"visibility":"hide",
       "supported_reasoning_levels":[{"effort":"low"}]},
      {"slug":"gpt-5.5","display_name":"GPT-5.5","default_reasoning_level":"ultra","priority":2,"visibility":"list",
       "supported_reasoning_levels":[{"effort":"low"},{"effort":"medium"},{"effort":"high"},{"effort":"xhigh"}]}
    ]}"#;

    #[test]
    fn the_listed_models_come_in_its_own_order_and_a_hidden_one_is_left_out() {
        let ids: Vec<String> = codex_models(CATALOG)
            .unwrap()
            .into_iter()
            .map(|m| m.id)
            .collect();
        assert_eq!(ids, ["gpt-6.2-sol", "gpt-5.5", "gpt-6-luna"]);
    }

    #[test]
    fn each_takes_the_levels_it_names_ultra_among_them() {
        let models = codex_models(CATALOG).unwrap();
        assert_eq!(models[0].label, "GPT-6.2-Sol");
        assert_eq!(
            models[0].efforts,
            ["low", "medium", "high", "xhigh", "max", "ultra"]
        );
        // gpt-5.5 has no max and no ultra in its list; its default (ultra) is not one of the levels it takes: none.
        assert_eq!(models[1].efforts, ["low", "medium", "high", "xhigh"]);
        assert_eq!(models[1].default_effort, None);
        assert_eq!(models[0].default_effort.as_deref(), Some("low"));
    }

    #[test]
    fn what_is_not_a_catalog_is_refused_and_says_so() {
        assert!(codex_models("not json").unwrap_err().contains("not JSON"));
        assert!(codex_models("{}").unwrap_err().contains("no models"));
        assert_eq!(codex_models(r#"{"models":[]}"#).unwrap(), []);
    }

    #[test]
    fn a_proxy_s_models_keep_what_the_catalog_says_of_them() {
        let catalog = codex_models(CATALOG).unwrap();
        let known = catalog[1].clone();
        let names = ["gemini-3.8-flash".to_string(), known.id.clone()];
        let choices = on_proxy(&names, catalog);
        assert_eq!(choices[0], known);
        assert_eq!(choices[1].id, "gemini-3.8-flash");
        assert!(choices[1].efforts.is_empty() && choices.len() == 2);
    }

    #[test]
    fn the_names_it_sends_are_names_the_launch_accepts() {
        for model in codex_models(CATALOG).unwrap() {
            assert!(
                crate::pty::shell::checked_model(&model.id).is_ok(),
                "{}",
                model.id
            );
        }
    }
}

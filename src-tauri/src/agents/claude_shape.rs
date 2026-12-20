//! The shape Claude Code wants of each of its settings. It passes over a whole settings file for one value of the wrong type,
//! and the file dummyPlane writes for a session (`super::claude_settings`) carries the app's own hooks and rules: what comes
//! in it from a file of the user's or of a project's goes through `sifted` first.
//!
//! The shapes are the published schema's (`claude_shape.json`, made by `scripts/claude-shape.mjs`), read strictly: a setting,
//! an inner field or a word of the schema this does not know does not fit. Where Claude Code 2.1.353 is stricter than its
//! schema, the script says so. What is left out is one setting less; what is let
//! through wrongly is every setting less.

use std::sync::LazyLock;

use serde_json::{Map, Value};

static SHAPES: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("claude_shape.json")).unwrap_or_default());

/// The integers Claude Code takes for one: those a double holds exactly.
const MOST: f64 = 9_007_199_254_740_991.0;

fn shape_of(key: &str) -> Option<&'static Value> {
    SHAPES["properties"].get(key)
}

/// Takes out of `settings` what Claude Code would pass over the whole of it for, and answers where each stood
/// (`cleanupPeriodDays`, `permissions.deny`, `env.NAME`): words somebody else wrote. One entry goes alone from a list, from a
/// map and from the hooks; any other setting goes whole, as half of it may say more than all of it.
pub fn sifted(settings: &mut Value) -> Vec<String> {
    let mut odd = Vec::new();
    match settings {
        Value::Object(map) => map.retain(|key, value| sift(key, value, &mut odd)),
        other => {
            *other = Value::Object(Map::new());
            odd.push(String::new());
        }
    }
    odd
}

/// The same for one setting: whether what is left of `value` is to be kept.
pub fn sift(key: &str, value: &mut Value, odd: &mut Vec<String>) -> bool {
    let Some(shape) = shape_of(key) else {
        odd.push(key.to_string());
        return false;
    };
    if is(shape, value) {
        return true;
    }
    let before = odd.len();
    match (key, &mut *value) {
        // Each of these stands by itself.
        ("permissions", Value::Object(kinds)) => kinds.retain(|kind, rules| {
            let shape = &shape["properties"][kind];
            let place = format!("{key}.{kind}");
            is(shape, rules) || (only_items(shape, rules, &place, odd) && is(shape, rules))
        }),
        ("hooks", Value::Object(events)) => events.retain(|event, groups| {
            let known = shape["properties"].get(event).is_some();
            let place = format!("{key}.{event}");
            match groups {
                Value::Array(groups) if known => {
                    groups.retain_mut(|group| only_handlers(group, &place, odd));
                    !groups.is_empty()
                }
                _ => {
                    odd.push(place);
                    false
                }
            }
        }),
        ("statusLine", Value::Object(fields)) => fields.retain(|field, said| {
            let fits = is(&shape["properties"][field], said);
            if !fits {
                odd.push(format!("{key}.{field}"));
            }
            fits
        }),
        // A map of entries: variables, plugins, skills.
        (_, Value::Object(entries)) if shape["additionalProperties"].is_object() => {
            entries.retain(|name, one| {
                let named = shape.get("propertyNames");
                let fits = named.is_none_or(|said| is(said, &Value::String(name.clone())))
                    && is(
                        (shape["properties"].get(name)).unwrap_or(&shape["additionalProperties"]),
                        one,
                    );
                if !fits {
                    odd.push(format!("{key}.{name}"));
                }
                fits
            });
        }
        (_, value) => {
            only_items(shape, value, key, odd);
        }
    }
    let kept = is(shape, value);
    if !kept && odd.len() == before {
        odd.push(key.to_string());
    }
    kept
}

/// Keeps the items of a list that fit, one by one. False when it is no list.
fn only_items(shape: &Value, value: &mut Value, place: &str, odd: &mut Vec<String>) -> bool {
    let (Some(item), Value::Array(list)) = (shape.get("items"), value) else {
        odd.push(place.to_string());
        return false;
    };
    let all = list.len();
    list.retain(|one| is(item, one));
    if list.len() < all {
        odd.push(place.to_string());
    }
    true
}

/// Keeps the handlers of a group of hooks that fit. One goes whole: without its `if` it would run where it should not.
fn only_handlers(group: &mut Value, place: &str, odd: &mut Vec<String>) -> bool {
    let defs = &SHAPES["$defs"];
    if is(&defs["hookMatcher"], group) {
        return true;
    }
    odd.push(place.to_string());
    if let Some(Value::Array(handlers)) = group.get_mut("hooks") {
        handlers.retain(|one| is(&defs["hookCommand"], one));
        return !handlers.is_empty() && is(&defs["hookMatcher"], group);
    }
    false
}

/// Whether `value` is what `shape` says, and nothing it does not say.
fn is(shape: &Value, value: &Value) -> bool {
    let Some(words) = shape.as_object() else {
        return shape == &Value::Bool(true);
    };
    words.iter().all(|(word, said)| match word.as_str() {
        "$ref" => said
            .as_str()
            .and_then(|to| SHAPES.pointer(to.strip_prefix('#')?))
            .is_some_and(|shape| is(shape, value)),
        "type" => is_a(said, value),
        "const" => said == value,
        "enum" => said.as_array().is_some_and(|those| those.contains(value)),
        "anyOf" | "oneOf" => {
            (said.as_array()).is_some_and(|those| those.iter().any(|one| is(one, value)))
        }
        "not" => !is(said, value),
        "items" => (value.as_array()).is_none_or(|list| list.iter().all(|one| is(said, one))),
        "properties" => (value.as_object()).is_none_or(|map| {
            map.iter().all(|(name, one)| match said.get(name) {
                Some(shape) => is(shape, one),
                // Claude Code may know it by now, as something else than what is here.
                None => words
                    .get("additionalProperties")
                    .is_some_and(Value::is_object),
            })
        }),
        "additionalProperties" => (value.as_object()).is_none_or(|map| {
            let known = words.get("properties");
            map.iter()
                .filter(|(name, _)| known.is_none_or(|known| known.get(name).is_none()))
                .all(|(_, one)| is(said, one))
        }),
        "propertyNames" => (value.as_object()).is_none_or(|map| {
            map.keys()
                .all(|name| is(said, &Value::String(name.clone())))
        }),
        "required" => (value.as_object()).is_none_or(|map| {
            let names = said.as_array().into_iter().flatten();
            names
                .filter_map(Value::as_str)
                .all(|name| map.contains_key(name))
        }),
        "minLength" => value
            .as_str()
            .is_none_or(|text| !under(text.encode_utf16().count(), said)),
        "minItems" => value.as_array().is_none_or(|list| !under(list.len(), said)),
        "maxItems" => value.as_array().is_none_or(|list| !over(list.len(), said)),
        "minimum" => value
            .as_f64()
            .is_none_or(|it| said.as_f64().is_some_and(|least| it >= least)),
        "maximum" => value
            .as_f64()
            .is_none_or(|it| said.as_f64().is_some_and(|most| it <= most)),
        "exclusiveMinimum" => value
            .as_f64()
            .is_none_or(|it| said.as_f64().is_some_and(|under| it > under)),
        "pattern" => value.as_str().is_none_or(|text| {
            said.as_str()
                .is_some_and(|said| reads(said, text) == Some(true))
        }),
        "format" => value
            .as_str()
            .is_none_or(|text| said == "uri" && tauri::Url::parse(text).is_ok()),
        // The same rule twice is no fault to Claude Code.
        "uniqueItems" => true,
        _ => false,
    })
}

fn under(count: usize, least: &Value) -> bool {
    least.as_u64().is_none_or(|least| (count as u64) < least)
}

fn over(count: usize, most: &Value) -> bool {
    most.as_u64().is_none_or(|most| count as u64 > most)
}

fn is_a(kind: &Value, value: &Value) -> bool {
    if let Value::Array(kinds) = kind {
        return kinds.iter().any(|kind| is_a(kind, value));
    }
    match kind.as_str() {
        Some("null") => value.is_null(),
        Some("string") => value.is_string(),
        Some("boolean") => value.is_boolean(),
        Some("object") => value.is_object(),
        Some("array") => value.is_array(),
        Some("number") => value.is_number(),
        Some("integer") => (value.as_f64()).is_some_and(|it| it.fract() == 0.0 && it.abs() <= MOST),
        _ => false,
    }
}

/// The schema's patterns, each read here by hand: none for one this does not know.
fn reads(pattern: &str, text: &str) -> Option<bool> {
    let word = |extra: &str| {
        text.chars()
            .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
    };
    Some(match pattern {
        "^[A-Za-z_][A-Za-z0-9_]*$" => {
            word("_") && !text.is_empty() && !text.starts_with(|c: char| c.is_ascii_digit())
        }
        "^[a-zA-Z0-9_-]+$" => word("_-") && !text.is_empty(),
        "\\.git$" | ".*\\.git$" => text.ends_with(".git"),
        "^..$" => text.chars().count() == 2,
        "^custom:.+" => text
            .strip_prefix("custom:")
            .is_some_and(|rest| !rest.is_empty()),
        "^(@[a-z0-9][a-z0-9._~-]*/)?[a-z0-9][a-z0-9._~-]*$" => {
            let part = |part: &str| {
                part.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
                    && part
                        .chars()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "._~-".contains(c))
            };
            match text.strip_prefix('@') {
                Some(scoped) => scoped
                    .split_once('/')
                    .is_some_and(|(a, b)| part(a) && part(b)),
                None => part(text),
            }
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::claude_settings::{Grants, apply_permission, settings_json, write_with};
    use super::*;
    use crate::pty::shell::{Permission, Role};

    /// Else the app's own hooks and rules would be what is taken out.
    #[test]
    fn what_dummyplane_writes_itself_fits() {
        let dir = tempfile::tempdir().unwrap();
        for role in [Role::Agent, Role::Fleet, Role::Manager] {
            let mut settings = settings_json("http://127.0.0.1:1/hook?t=x", role);
            apply_permission(&mut settings, Some(Permission::Work), role);
            assert_eq!(sifted(&mut settings), Vec::<String>::new(), "{role:?}");
            let choices = json!({ "skillOverrides": { "a": "off" }, "enabledPlugins": { "a@b": false }, "outputStyle": "default" });
            let grants = Grants {
                permission: None,
                linear: true,
                ..Grants::default()
            };
            let file = write_with(
                dir.path(),
                "n1",
                "http://127.0.0.1:1/hook",
                role,
                None,
                grants,
                Some(&choices),
                Some("dark"),
                None,
            );
            let mut settings: Value =
                serde_json::from_slice(&std::fs::read(file.unwrap()).unwrap()).unwrap();
            assert_eq!(sifted(&mut settings), Vec::<String>::new(), "{role:?}");
        }
        assert!(
            SHAPES["properties"]["hooks"]["properties"]
                .get("PreSkillShellCommand")
                .is_some()
        );
    }

    #[test]
    fn the_schema_says_nothing_this_cannot_read() {
        fn words(shape: &Value, told: &mut Vec<String>) {
            match shape {
                Value::Object(map) => {
                    for (word, said) in map {
                        match word.as_str() {
                            "properties" => {
                                (said.as_object().unwrap().values())
                                    .for_each(|one| words(one, told));
                            }
                            "pattern" => {
                                let pattern = said.as_str().unwrap();
                                if reads(pattern, "").is_none() {
                                    told.push(pattern.to_string());
                                }
                            }
                            "items"
                            | "additionalProperties"
                            | "propertyNames"
                            | "not"
                            | "anyOf"
                            | "oneOf" => words(said, told),
                            "$ref" => {
                                let to = said.as_str().unwrap().strip_prefix('#').unwrap();
                                assert!(SHAPES.pointer(to).is_some(), "{to}");
                            }
                            "type" | "const" | "enum" | "required" | "minLength" | "minItems"
                            | "maxItems" | "minimum" | "maximum" | "exclusiveMinimum"
                            | "uniqueItems" | "format" => {}
                            other => told.push(other.to_string()),
                        }
                    }
                }
                Value::Array(list) => list.iter().for_each(|one| words(one, told)),
                _ => {}
            }
        }
        let mut told = Vec::new();
        for part in ["$defs", "properties"] {
            let shapes = SHAPES[part].as_object().unwrap();
            assert!(!shapes.is_empty());
            shapes.values().for_each(|shape| words(shape, &mut told));
        }
        assert_eq!(told, Vec::<String>::new());
        assert!(SHAPES["properties"].as_object().unwrap().len() > 130);
    }

    /// Each of these made Claude Code pass over the whole file (tried on 2.1.353), or may.
    #[test]
    fn one_odd_value_goes_alone() {
        for (odd, place) in [
            (json!({ "cleanupPeriodDays": "x" }), "cleanupPeriodDays"),
            (json!({ "cleanupPeriodDays": 0 }), "cleanupPeriodDays"),
            (json!({ "cleanupPeriodDays": 1.5 }), "cleanupPeriodDays"),
            (json!({ "cleanupPeriodDays": 1e300 }), "cleanupPeriodDays"),
            (json!({ "model": 5 }), "model"),
            (json!({ "model": null }), "model"),
            (json!({ "outputStyle": 5 }), "outputStyle"),
            (json!({ "includeCoAuthoredBy": "x" }), "includeCoAuthoredBy"),
            (json!({ "effortLevel": "most" }), "effortLevel"),
            (json!({ "permissions": "x" }), "permissions"),
            (
                json!({ "permissions": { "deny": "x" } }),
                "permissions.deny",
            ),
            (json!({ "permissions": { "ask": [{}] } }), "permissions.ask"),
            (
                json!({ "permissions": { "disableAutoMode": 5 } }),
                "permissions.disableAutoMode",
            ),
            (
                json!({ "permissions": { "defaultMode": "any" } }),
                "permissions.defaultMode",
            ),
            (
                json!({ "permissions": { "more": true } }),
                "permissions.more",
            ),
            (
                json!({ "skillOverrides": { "a": true } }),
                "skillOverrides.a",
            ),
            (json!({ "enabledPlugins": "x" }), "enabledPlugins"),
            (
                json!({ "enabledPlugins": { "a@b": 1 } }),
                "enabledPlugins.a@b",
            ),
            (json!({ "env": { "A": { "b": 1 } } }), "env.A"),
            (json!({ "env": { "A": null } }), "env.A"),
            (json!({ "deniedMcpServers": "x" }), "deniedMcpServers"),
            (
                json!({ "deniedMcpServers": [{ "serverName": 1 }] }),
                "deniedMcpServers",
            ),
            (
                json!({ "sandbox": { "network": { "deniedDomains": "x" } } }),
                "sandbox",
            ),
            (
                json!({ "sandbox": { "enabled": true, "more": 1 } }),
                "sandbox",
            ),
            (json!({ "hooks": [] }), "hooks"),
            (json!({ "hooks": { "Stop": "x" } }), "hooks.Stop"),
            (json!({ "hooks": { "Stopped": [] } }), "hooks.Stopped"),
            (
                json!({ "hooks": { "Stop": [{ "hooks": [{ "type": "command" }] }] } }),
                "hooks.Stop",
            ),
            (
                json!({ "hooks": { "Stop": [{ "matcher": 1, "hooks": [] }] } }),
                "hooks.Stop",
            ),
            (json!({ "statusLine": { "type": "command" } }), "statusLine"),
            (
                json!({ "spinnerVerbs": { "verbs": ["Thinking"] } }),
                "spinnerVerbs",
            ),
            (
                json!({ "permissions": { "defaultMode": "delegate" } }),
                "permissions.defaultMode",
            ),
            (
                json!({ "blockedMarketplaces": [{ "source": "npm", "package": "A" }] }),
                "blockedMarketplaces",
            ),
            (json!({ "unheardOf": 1 }), "unheardOf"),
        ] {
            let mut settings =
                json!({ "language": "French", "permissions": { "deny": ["Bash(rm *)"] } });
            let mut all = odd.clone();
            for (key, value) in settings.as_object_mut().unwrap() {
                if all.get(key).is_none() {
                    all[key] = value.clone();
                }
            }
            assert_eq!(sifted(&mut all), [place], "{odd}");
            assert_eq!(all["language"], "French", "{odd}");
            assert!(
                all.as_object()
                    .unwrap()
                    .iter()
                    .all(|(key, value)| shape_of(key).is_some_and(|shape| is(shape, value))),
                "{all}"
            );
            assert_eq!(sifted(&mut all), Vec::<String>::new(), "{odd}");
            if odd.get("permissions").is_none() {
                assert_eq!(all["permissions"]["deny"], json!(["Bash(rm *)"]), "{odd}");
            }
        }
        let mut none = json!([1]);
        assert_eq!((sifted(&mut none), none), (vec![String::new()], json!({})));
    }

    #[test]
    fn what_fits_beside_it_stays() {
        let handler = json!({ "type": "command", "command": "check" });
        let mut settings = json!({
            "env": { "A": "1", "B": [2], "CLAUDE_CODE_SIMPLE": "" },
            "permissions": { "deny": ["Read(/a)", 5, "ANewTool(x)", "Read(/a)"], "allow": "x", "defaultMode": "plan" },
            "hooks": {
                "PreToolUse": [
                    { "matcher": "Bash", "hooks": [handler, { "type": "command", "command": "c", "timeout": "5" }] },
                    { "matcher": "Edit", "hooks": [{ "type": "odd" }] },
                ],
                "Stop": [{ "hooks": [handler] }],
            },
            "statusLine": { "type": "command", "command": "line", "padding": null, "refreshInterval": "5" },
            "skillOverrides": { "a": "off", "b": "sometimes" },
        });
        let odd = sifted(&mut settings);
        assert_eq!(
            settings,
            json!({
                "env": { "A": "1", "CLAUDE_CODE_SIMPLE": "" },
                "permissions": { "deny": ["Read(/a)", "ANewTool(x)", "Read(/a)"], "defaultMode": "plan" },
                "hooks": {
                    "PreToolUse": [{ "matcher": "Bash", "hooks": [handler] }],
                    "Stop": [{ "hooks": [handler] }],
                },
                "statusLine": { "type": "command", "command": "line" },
                "skillOverrides": { "a": "off" },
            })
        );
        assert_eq!(odd.len(), 8, "{odd:?}");
    }
}

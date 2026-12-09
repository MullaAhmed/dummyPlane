//! What Codex's plan has left, and what a thread has used, read from the thread's rollout file
//! (`$CODEX_HOME/sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl`) when a turn ends. Codex writes a
//! `token_count` event into it after each model call, with the plan's rate-limit windows beside the token counts:
//!
//! `{"timestamp":…,"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":…,
//! "cached_input_tokens":…,"output_tokens":…,"reasoning_output_tokens":…,"total_tokens":…},"model_context_window":…},
//! "rate_limits":{"primary":{"used_percent":95.0,"window_minutes":43200,"resets_at":1796854562},"secondary":null,
//! "plan_type":"free",…}}}`
//!
//! (the shape of a Codex 0.17x rollout). Codex does not promise that file's format: whatever does not read as that is
//! no usage, never an error, and the meter's other sources are untouched (AN-28).

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use serde::Serialize;
use serde_json::Value;

/// The end of the file that is read: a turn's `token_count` is among its last lines, and a rollout grows to megabytes.
const TAIL_BYTES: u64 = 512 * 1024;

/// One of the plan's windows.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub used_percent: f64,
    /// How long it is: 300 (5 hours), 10080 (a week), 43200 (30 days, the free plan's).
    pub window_minutes: u64,
    /// Epoch milliseconds.
    pub resets_at: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    pub input: u64,
    pub cached_input: u64,
    pub output: u64,
    pub reasoning: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexUsage {
    pub plan_type: Option<String>,
    pub primary: Option<Window>,
    pub secondary: Option<Window>,
    /// What the whole thread has used so far.
    pub tokens: Option<Tokens>,
    pub context_window: Option<u64>,
}

fn window(value: &Value) -> Option<Window> {
    let used_percent = value["used_percent"].as_f64()?;
    let window_minutes = value["window_minutes"].as_u64()?;
    Some(Window {
        used_percent,
        window_minutes,
        // Seconds in the file, milliseconds everywhere else in the app.
        resets_at: value["resets_at"]
            .as_u64()
            .and_then(|seconds| seconds.checked_mul(1000)),
    })
}

fn tokens(value: &Value) -> Option<Tokens> {
    let count = |key: &str| value[key].as_u64().unwrap_or(0);
    value["total_tokens"].as_u64()?;
    Some(Tokens {
        input: count("input_tokens"),
        cached_input: count("cached_input_tokens"),
        output: count("output_tokens"),
        reasoning: count("reasoning_output_tokens"),
        total: count("total_tokens"),
    })
}

/// The newest `token_count` of `text` that says anything: its plan windows, its thread's tokens. A line cut by the
/// start of a tail read, or that is no JSON, is skipped.
pub fn latest(text: &str) -> Option<CodexUsage> {
    text.lines().rev().find_map(|line| {
        if !line.contains("token_count") {
            return None;
        }
        let event: Value = serde_json::from_str(line).ok()?;
        let payload = &event["payload"];
        if event["type"] != "event_msg" || payload["type"] != "token_count" {
            return None;
        }
        let limits = &payload["rate_limits"];
        let usage = CodexUsage {
            plan_type: limits["plan_type"].as_str().map(String::from),
            primary: window(&limits["primary"]),
            secondary: window(&limits["secondary"]),
            tokens: tokens(&payload["info"]["total_token_usage"]),
            context_window: payload["info"]["model_context_window"].as_u64(),
        };
        (usage.primary.is_some() || usage.secondary.is_some() || usage.tokens.is_some())
            .then_some(usage)
    })
}

/// The last `TAIL_BYTES` of the file, from a line's start when it can be told.
fn tail(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let size = file.metadata()?.len();
    let start = size.saturating_sub(TAIL_BYTES);
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.take(TAIL_BYTES).read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    // A read that began mid-file starts mid-line: that line is not read.
    Ok(match (start > 0, text.find('\n')) {
        (true, Some(at)) => text[at + 1..].to_string(),
        _ => text,
    })
}

/// What the thread's rollout last said, none when it is not found or says nothing readable.
pub fn read(home: &Path, thread: &str) -> Option<CodexUsage> {
    let path = super::codex_profile::rollout(home, thread)?;
    latest(&tail(&path).ok()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A turn's `token_count` as a Codex 0.17x rollout holds it (a free plan's one 30-day window).
    const FREE: &str = r#"{"timestamp":"2026-12-03T07:55:12.701Z","ordinal":16,"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":20788,"cached_input_tokens":0,"cache_write_input_tokens":0,"output_tokens":5,"reasoning_output_tokens":0,"total_tokens":20793},"last_token_usage":{"input_tokens":20788,"cached_input_tokens":0,"cache_write_input_tokens":0,"output_tokens":5,"reasoning_output_tokens":0,"total_tokens":20793},"last_usage_includes_reasoning":true,"model_context_window":258400},"rate_limits":{"limit_id":"codex","limit_name":null,"primary":{"used_percent":95.0,"window_minutes":43200,"resets_at":1796854562},"secondary":null,"credits":{"has_credits":false,"unlimited":false,"balance":null},"individual_limit":null,"spend_control_reached":null,"plan_type":"free","rate_limit_reached_type":null}}}"#;

    const PAID: &str = r#"{"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":900,"cached_input_tokens":400,"output_tokens":100,"reasoning_output_tokens":30,"total_tokens":1000},"model_context_window":400000},"rate_limits":{"primary":{"used_percent":12.5,"window_minutes":300,"resets_at":1796860000},"secondary":{"used_percent":40.0,"window_minutes":10080,"resets_at":1797300000},"plan_type":"plus"}}}"#;

    #[test]
    fn a_free_plan_has_one_window_and_the_threads_tokens() {
        let usage = latest(FREE).unwrap();
        assert_eq!(usage.plan_type.as_deref(), Some("free"));
        assert_eq!(
            usage.primary,
            Some(Window {
                used_percent: 95.0,
                window_minutes: 43200,
                resets_at: Some(1_796_854_562_000)
            })
        );
        assert_eq!(usage.secondary, None);
        assert_eq!(usage.tokens.as_ref().unwrap().total, 20793);
        assert_eq!(usage.tokens.as_ref().unwrap().input, 20788);
        assert_eq!(usage.context_window, Some(258400));
    }

    #[test]
    fn a_paid_plan_has_a_session_window_and_a_weekly_one() {
        let usage = latest(PAID).unwrap();
        assert_eq!(usage.plan_type.as_deref(), Some("plus"));
        assert_eq!(usage.primary.as_ref().unwrap().window_minutes, 300);
        assert_eq!(usage.secondary.as_ref().unwrap().window_minutes, 10080);
        assert_eq!(usage.secondary.unwrap().resets_at, Some(1_797_300_000_000));
        let tokens = usage.tokens.unwrap();
        assert_eq!((tokens.cached_input, tokens.reasoning), (400, 30));
    }

    #[test]
    fn the_newest_count_that_says_something_wins() {
        // A later count with neither windows nor tokens (a turn that failed before a call) does not hide an earlier one.
        let empty = r#"{"type":"event_msg","payload":{"type":"token_count","info":null,"rate_limits":null}}"#;
        let other =
            r#"{"type":"event_msg","payload":{"type":"agent_message","message":"token_count"}}"#;
        let text = format!("{FREE}\n{PAID}\n{empty}\n{other}\n");
        assert_eq!(latest(&text).unwrap().plan_type.as_deref(), Some("plus"));
        assert_eq!(
            latest(&format!("{FREE}\n{empty}\n"))
                .unwrap()
                .plan_type
                .as_deref(),
            Some("free")
        );
    }

    #[test]
    fn what_is_not_a_rollout_is_no_usage() {
        assert_eq!(latest(""), None);
        assert_eq!(latest("not json token_count"), None);
        assert_eq!(latest(r#"{"type":"session_meta","payload":{}}"#), None);
        assert_eq!(
            latest(
                r#"{"type":"event_msg","payload":{"type":"token_count","rate_limits":{"primary":{"used_percent":"high"}}}}"#
            ),
            None
        );
    }

    #[test]
    fn a_big_rollout_is_read_from_its_tail_and_a_cut_first_line_is_left_out() {
        let home = tempfile::tempdir().unwrap();
        let thread = "01a1c9a1-5e88-7920-b099-408693fc32af";
        let day = home.path().join("sessions/2026/12/03");
        std::fs::create_dir_all(&day).unwrap();
        let file = day.join(format!("rollout-2026-12-03T13-25-05-{thread}.jsonl"));
        // Far more than the tail of filler, an old count before it, the newest at the end.
        let filler = format!(
            "{{\"type\":\"response_item\",\"payload\":\"{}\"}}\n",
            "x".repeat(1000)
        );
        let mut text = format!("{PAID}\n");
        text.push_str(&filler.repeat(700));
        text.push_str(FREE);
        text.push('\n');
        std::fs::write(&file, text).unwrap();
        assert!(std::fs::metadata(&file).unwrap().len() > TAIL_BYTES);
        assert_eq!(
            read(home.path(), thread).unwrap().plan_type.as_deref(),
            Some("free")
        );
        assert_eq!(
            read(home.path(), "00000000-0000-4000-8000-000000000000"),
            None
        );
    }
}

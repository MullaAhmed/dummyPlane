//! An approval taken back: the next look holds again, and only what a press gave goes.

use serde_json::json;

use super::approval_tests::{P, Pc, hook};
use super::approvals::How;
use super::setup::Piece;
use super::waiting::{self, Chosen, Decision, Where};

#[test]
fn what_was_approved_by_a_press_waits_again_after_it_is_taken_back() {
    let pc = Pc::new();
    let settings = json!({ "hooks": { "Stop": [hook("echo approved by mistake")] } }).to_string();
    pc.put(".claude/settings.json", &settings);
    let chosen: Vec<Chosen> = pc
        .look()
        .waits
        .iter()
        .map(|one| Chosen {
            id: one.unit.id.clone(),
            fingerprint: one.unit.fingerprint.clone().unwrap(),
        })
        .collect();
    let at = Where {
        project_id: P,
        project: &pc.project,
        folder: &pc.project,
        program: None,
        installed: &|_| None,
    };
    waiting::decide(&pc.approvals, &pc.db, at, &chosen, Decision::Approve);
    assert!(pc.look().waits.is_empty());
    let given = pc.approvals.given(&pc.db, P).unwrap();
    assert!(given > 0);
    assert_eq!(pc.approvals.take_back(&pc.db, P).unwrap(), given);
    assert_eq!(pc.look().waits.len(), 1);
    assert_eq!(pc.approvals.given(&pc.db, P).unwrap(), 0);
}

#[test]
fn what_was_there_on_the_first_day_and_what_the_user_wrote_stay() {
    let pc = Pc::new();
    let piece = |digest: &str| Piece {
        path: ".claude/settings.json".into(),
        entry: "hooks.Stop".into(),
        digest: digest.into(),
    };
    for (digest, how) in [
        ("press", How::Approved),
        ("first day", How::Before),
        ("written", How::Made),
    ] {
        assert!(
            pc.approvals
                .approve(&pc.db, P, &[(piece(digest), None)], how)
        );
    }
    assert_eq!(pc.approvals.take_back(&pc.db, P).unwrap(), 1);
    let (known, read) = pc.approvals.of(&pc.db, P);
    assert!(read);
    assert!(!known.approves(&piece("press")));
    assert!(known.approves(&piece("first day")) && known.approves(&piece("written")));
}

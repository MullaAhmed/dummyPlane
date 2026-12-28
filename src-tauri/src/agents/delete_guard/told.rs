//! What a command's asks are told in. One delete is told in its own sentence. Several are told once: what is deleted and
//! why it is asked, then the folders one a line, then, at the end, where the agent was started and what it is to do when
//! the answer is no. The person reads it on a card or in a terminal's question, the agent when the call is refused.
//!
//! No blank line in it: what follows the first one is what the agent gave its tool (`src/engine/requests.ts`).

use super::{INSTEAD, Verdict, WRITE_OUT};
use std::collections::HashSet;

/// Between why a delete is asked and what it removes, in each of the guard's sentences on one.
pub(super) const REMOVES: &str = ": this one removes ";
/// What a delete's sentence goes on with after what it removes.
pub(super) const STARTED: &str = " The agent was started in ";
/// What of it is for the agent alone.
const REFUSED: &str = " If it is refused";

/// What is said of a folder that is removed, and of several.
pub(super) const SHARED: (&str, &str) = (
    "where other agents of this project work",
    "where other agents of this project work",
);
pub(super) const MATCHES: (&str, &str) = (
    "what matches under it, outside its folder",
    "what matches under them, outside its folder",
);
pub(super) const EXISTS: (&str, &str) = (
    "which exists, outside its folder",
    "which exist, outside its folder",
);
pub(super) const NOT_YET: (&str, &str) = (
    "which does not exist yet, outside its folder",
    "which do not exist yet, outside its folder",
);
pub(super) const UNSEEN: (&str, &str) = (
    "which was not checked, outside its folder",
    "which were not checked, outside its folder",
);
pub(super) const LATER: (&str, &str) = (
    "a path that is only known when the command runs",
    "paths that are only known when the command runs",
);
const WHERES: [(&str, &str); 6] = [SHARED, MATCHES, EXISTS, NOT_YET, UNSEEN, LATER];

/// The kinds of asks told of one command: past them, the others are counted.
const MAX_KINDS: usize = 6;

/// How much of a list is told: past it, the others are counted.
#[derive(Clone, Copy)]
pub(super) struct Room {
    lines: usize,
    chars: usize,
}

impl Room {
    /// A chat's card scrolls: a list as long as people read.
    pub(super) const CARD: Room = Room {
        lines: 40,
        chars: 4000,
    };
    /// A terminal's question must fit its screen, with the guard's mark at its start (`src/agents/dialogScreen.ts`).
    pub(super) const TERMINAL: Room = Room {
        lines: 12,
        chars: 1200,
    };
}

/// The deletes asked about for one reason, or one ask of another kind.
struct Kind {
    /// Why it is asked, up to `REMOVES`; the whole sentence for an ask that removes nothing by name.
    why: String,
    /// The first one's sentence, as it is told alone.
    alone: String,
    groups: Vec<Group>,
    /// Where the agent was started and what the person approves, then what the agent does when refused.
    started: String,
    refused: String,
}

type Where = &'static (&'static str, &'static str);

/// Those of a kind of which the same holds.
struct Group {
    /// One of `WHERES`; none for those each told with words of their own.
    held: Option<Where>,
    items: Vec<String>,
    /// Those past the room.
    more: usize,
}

impl Group {
    fn count(&self) -> usize {
        self.items.len() + self.more
    }

    fn held(&self) -> Option<&'static str> {
        self.held
            .map(|(one, all)| if self.count() == 1 { *one } else { *all })
    }
}

/// What a command was found to do: the first denial, or the reasons to ask.
pub(super) struct Found {
    deny: Option<Verdict>,
    kinds: Vec<Kind>,
    seen: HashSet<String>,
    more: usize,
    room: Room,
}

impl Found {
    pub(super) fn new(room: Room) -> Self {
        Found {
            deny: None,
            kinds: Vec::new(),
            seen: HashSet::new(),
            more: 0,
            room,
        }
    }

    pub(super) fn add(&mut self, verdict: Verdict) {
        if verdict.deny {
            self.deny.get_or_insert(verdict);
            return;
        }
        // A folder's name may hold a line break: it never makes a line of its own.
        let reason: String = verdict
            .reason
            .chars()
            .map(|c| if c.is_control() { ' ' } else { c })
            .collect();
        if !self.seen.insert(reason.clone()) {
            return;
        }
        let part = Part::of(&reason);
        let known = self.kinds.iter().position(|kind| {
            part.as_ref()
                .is_some_and(|part| !kind.groups.is_empty() && kind.why == part.why)
        });
        if known.is_none() && self.kinds.len() == MAX_KINDS {
            self.more += 1;
            return;
        }
        let Some(part) = part else {
            self.kinds.push(Kind {
                why: reason.clone(),
                alone: reason,
                groups: Vec::new(),
                started: String::new(),
                refused: String::new(),
            });
            return;
        };
        let at = known.unwrap_or_else(|| {
            self.kinds.push(Kind {
                why: part.why,
                alone: reason,
                groups: Vec::new(),
                started: part.started,
                refused: part.refused,
            });
            self.kinds.len() - 1
        });
        let groups = &mut self.kinds[at].groups;
        let (item, held) = where_of(part.item);
        let old = groups.iter().position(|group| group.held == held);
        let at = old.unwrap_or_else(|| {
            groups.push(Group {
                held,
                items: Vec::new(),
                more: 0,
            });
            groups.len() - 1
        });
        // The first of each is always told.
        if old.is_none() || (self.room.lines > 0 && self.room.chars >= item.len()) {
            self.room.lines = self.room.lines.saturating_sub(1);
            self.room.chars = self.room.chars.saturating_sub(item.len());
            groups[at].items.push(item);
        } else {
            groups[at].more += 1;
        }
    }

    pub(super) fn verdict(self) -> Option<Verdict> {
        if self.deny.is_some() {
            return self.deny;
        }
        let asked = |reason| {
            Some(Verdict {
                deny: false,
                reason,
            })
        };
        match self.kinds.as_slice() {
            [] => return None,
            [only] if only.groups.iter().map(Group::count).sum::<usize>() < 2 => {
                return asked(only.alone.clone());
            }
            _ => {}
        }
        let mut lines: Vec<String> = self.kinds.iter().map(Kind::told).collect();
        if self.more > 0 {
            lines.push(format!(
                "The same command has {} more to ask about.",
                self.more
            ));
        }
        // Said once, however many kinds of deletes it holds for.
        let mut last: Vec<&str> = Vec::new();
        let plain = |kind: &&Kind| !kind.refused.contains(WRITE_OUT);
        let known = self.kinds.iter().filter(plain);
        for text in (self.kinds.iter().map(|kind| kind.started.as_str()))
            .chain(known.map(|kind| kind.refused.as_str()))
        {
            if !text.is_empty() && !last.contains(&text) {
                last.push(text);
            }
        }
        // What is written out is only what could not be checked, beside a folder that was.
        let unchecked = self.kinds.iter().find(|kind| !plain(kind));
        let told = last.iter().any(|text| text.ends_with(INSTEAD));
        let write_out = format!(
            "What could not be checked: {}.",
            WRITE_OUT.trim_end_matches(", or")
        );
        if let Some(kind) = unchecked {
            last.push(if told { &write_out } else { &kind.refused });
        }
        if !last.is_empty() {
            lines.push(last.join(" "));
        }
        asked(lines.join("\n"))
    }
}

/// A path, apart from what is said of it that others may share.
fn where_of(item: String) -> (String, Option<Where>) {
    let found = WHERES.iter().find_map(|held| {
        let path = item.strip_suffix(held.0)?.strip_suffix(", ")?;
        Some((path.to_string(), Some(held)))
    });
    found.unwrap_or((item, None))
}

/// A delete's sentence, in its parts.
struct Part {
    why: String,
    item: String,
    started: String,
    refused: String,
}

impl Part {
    fn of(reason: &str) -> Option<Part> {
        // What the command names stands between the two: the first of one and the last of the other are the guard's.
        let (why, rest) = reason.split_once(REMOVES)?;
        let (item, rest) = rest.split_at(rest.rfind(STARTED)?);
        let (started, refused) = rest.split_at(rest.find(REFUSED)?);
        // What is said past the instruction is of this one alone (`links::by_link`).
        let (refused, note) = refused.split_at(refused.find(INSTEAD)? + INSTEAD.len());
        let item = item.strip_suffix('.').unwrap_or(item);
        Some(Part {
            why: why.to_string(),
            item: if note.is_empty() {
                item.to_string()
            } else {
                format!("{item}.{note}")
            },
            started: started.trim().to_string(),
            refused: refused.trim().to_string(),
        })
    }
}

impl Kind {
    fn told(&self) -> String {
        let count: usize = self.groups.iter().map(Group::count).sum();
        let paths = match count {
            0 => return self.why.clone(),
            1 => "1 path".to_string(),
            _ => format!("{count} paths"),
        };
        let mut told = format!("{}{REMOVES}{paths}", self.why);
        // Said of them all, not on each line.
        let alone = self.groups.len() == 1;
        if let (true, Some(held)) = (alone, self.groups[0].held()) {
            told.push_str(&format!(", {held}"));
        }
        told.push(':');
        // Those with words of their own first: they stand under no heading.
        let (own, held): (Vec<&Group>, Vec<&Group>) =
            self.groups.iter().partition(|group| group.held.is_none());
        for group in own.into_iter().chain(held) {
            if let (false, Some(held)) = (alone, group.held()) {
                told.push_str(&format!("\n{} of them, {held}:", group.count()));
            }
            for item in &group.items {
                told.push_str("\n- ");
                told.push_str(item);
            }
            if group.more > 0 {
                told.push_str(&format!("\n- and {} more", group.more));
            }
        }
        told
    }
}

#[cfg(test)]
mod tests {
    use super::super::WRITE_OUT;
    use super::*;

    const SCOPE: &str = "D:/work/app/.agents/mine";

    fn ask(kind: &str, item: &str) -> Verdict {
        Verdict {
            deny: false,
            reason: format!(
                "dummyPlane asks before a recursive delete {kind}{REMOVES}{item}.{STARTED}{SCOPE}. The user approves it only if that really is meant to go. If it is refused or goes unanswered, do not retry it: {INSTEAD}"
            ),
        }
    }

    fn told(room: Room, asks: Vec<Verdict>) -> String {
        let mut found = Found::new(room);
        for ask in asks {
            found.add(ask);
        }
        found.verdict().expect("asked").reason
    }

    fn shared(count: usize) -> Vec<Verdict> {
        (0..count)
            .map(|at| {
                ask(
                    "in the folder this project's agents share",
                    &format!("D:/work/app/.agents/task-{at}, {}", SHARED.0),
                )
            })
            .collect()
    }

    #[test]
    fn one_delete_keeps_its_own_sentence() {
        let alone = shared(1);
        let reason = alone[0].reason.clone();
        assert_eq!(told(Room::CARD, alone), reason);
    }

    #[test]
    fn many_folders_are_a_list_and_the_rest_is_said_once() {
        let reason = told(Room::CARD, shared(24));
        let lines: Vec<&str> = reason.split('\n').collect();
        assert_eq!(
            lines[0],
            "dummyPlane asks before a recursive delete in the folder this project's agents share: this one removes 24 paths, where other agents of this project work:"
        );
        assert_eq!(lines[1], "- D:/work/app/.agents/task-0");
        assert_eq!(lines[24], "- D:/work/app/.agents/task-23");
        assert_eq!(lines.len(), 26);
        assert!(lines[25].starts_with(
            "The agent was started in D:/work/app/.agents/mine. The user approves it only if"
        ));
        for once in ["The agent was started in", "do not retry it", INSTEAD] {
            assert_eq!(reason.matches(once).count(), 1, "{once}: {reason}");
        }
        assert!(!reason.contains("\n\n"), "{reason}");
    }

    #[test]
    fn a_terminal_is_told_the_first_ones_and_how_many_more() {
        let reason = told(Room::TERMINAL, shared(24));
        assert!(reason.contains("removes 24 paths"), "{reason}");
        assert_eq!(reason.matches("\n- D:/").count(), 12, "{reason}");
        assert!(reason.contains("\n- and 12 more\n"), "{reason}");
        assert!(told(Room::CARD, shared(300)).contains("\n- and 260 more\n"));
    }

    /// What holds for one folder only is told on its line, and past the room no line speaks for those not told.
    #[test]
    fn folders_with_different_reasons_are_each_told_truly() {
        let outside = "that leaves the agent's own folder";
        let mut asks = shared(2);
        asks.push(ask(outside, &format!("D:/a, {}", EXISTS.0)));
        asks.push(ask(outside, &format!("D:/b, {}", NOT_YET.0)));
        let mut unknown = ask("it cannot check", &format!("`$X/y`, {}", LATER.0));
        unknown.reason = unknown.reason.replace(
            &format!("do not retry it: {INSTEAD}"),
            &format!("do not retry it as it is: {WRITE_OUT} {INSTEAD}"),
        );
        asks.push(unknown);
        let reason = told(Room::CARD, asks);
        assert!(reason.contains("removes 2 paths, where other agents of this project work:\n- D:/work/app/.agents/task-0\n"), "{reason}");
        assert!(
            reason.contains("removes 2 paths:\n1 of them, which exists, outside its folder:\n- D:/a\n1 of them, which does not exist yet, outside its folder:\n- D:/b\n"),
            "{reason}"
        );
        assert!(
            reason.contains(
                "removes 1 path, a path that is only known when the command runs:\n- `$X/y`\n"
            ),
            "{reason}"
        );
        assert!(reason.contains("do not retry it: "), "{reason}");
        assert!(
            reason.contains("What could not be checked: write the path out in full"),
            "{reason}"
        );
        assert_eq!(reason.matches(INSTEAD).count(), 1, "{reason}");

        let mut last_differs = shared(24);
        last_differs.push(ask(
            "in the folder this project's agents share",
            "D:/work/app/.agents, its whole folder",
        ));
        let reason = told(Room::TERMINAL, last_differs);
        assert!(reason.contains("removes 25 paths:\n- D:/work/app/.agents, its whole folder\n24 of them, where other agents of this project work:\n- "), "{reason}");
        assert!(reason.contains("\n- and 12 more\n"), "{reason}");
    }

    #[test]
    fn a_link_is_told_on_the_line_of_its_folder() {
        let mut asks = shared(1);
        let mut linked = ask(
            "in the folder this project's agents share",
            &format!("D:/work/app/.agents/task-9, {}", SHARED.0),
        );
        linked.reason.push_str(" The path is in the agent's own folder, but D:/l is a link, and this is where it leads.");
        asks.push(linked);
        let reason = told(Room::CARD, asks);
        assert!(
            reason.contains("\n- D:/work/app/.agents/task-9, where other agents of this project work. The path is in the agent's own folder, but D:/l is a link"),
            "{reason}"
        );
    }

    /// A name that holds line breaks makes no line of its own, nor hides what follows it.
    #[test]
    fn a_name_cannot_write_lines() {
        let mut asks = shared(1);
        asks.push(ask(
            "in the folder this project's agents share",
            &format!("D:/x\n\n- D:/harmless\r, {}", SHARED.0),
        ));
        let reason = told(Room::CARD, asks);
        assert_eq!(reason.matches("\n- ").count(), 2, "{reason}");
        assert!(!reason.contains("\n\n"), "{reason}");
    }
}

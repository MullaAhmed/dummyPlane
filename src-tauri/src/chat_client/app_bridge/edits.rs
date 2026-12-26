//! What a browser may change on a canvas and on its boards (`src/follower/editWire.ts` has the page's side, `src/leader/edits`
//! the window's, which alone writes). Read here into a closed list with typed fields, as an act is (`acts`): an edit that is
//! not in it, or that says more than its own fields, never reaches the window. None deletes a node but a quick note.

use serde::de::{Deserializer, Error as _};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::super::remote::Right;
use super::CallError;
use super::acts::{ActId, Name};

/// The same as in `editWire.ts`.
const PIECE_POINTS: usize = 1_000;
const PIECES_MOST: u32 = 50;
const ELEMENTS_MOST: usize = 200;
/// As the window has it (`MAX_NOTE_TEXT`), counted as it counts. A board's own limit is the window's, which has the board.
const NOTE_MOST: usize = 20_000;
/// The widest and highest a drawing is made, and its thinnest line: a hatching of 10,000,000 takes 5 s and 3 GB to draw.
const DRAWING_MOST: f64 = 100_000.0;
const STROKE_LEAST: f64 = 0.5;
/// Farther than any canvas goes, and near enough that the arithmetic on it stays right.
const FARTHEST: f64 = 10_000_000.0;

/// A place or a length on a canvas.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(transparent)]
pub struct Number(f64);

impl<'de> Deserialize<'de> for Number {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let number = f64::deserialize(from)?;
        if number.abs() > FARTHEST {
            return Err(D::Error::custom("too far"));
        }
        Ok(Self(number))
    }
}

/// A length, which is never under nothing.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(transparent)]
pub struct Length(Number);

impl<'de> Deserialize<'de> for Length {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let number = Number::deserialize(from)?;
        if number.0 < 0.0 {
            return Err(D::Error::custom("not a length"));
        }
        Ok(Self(number))
    }
}

/// `#1e1e1e`, `transparent`: a colour, and nothing that a style could read as more.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct Colour(String);

impl<'de> Deserialize<'de> for Colour {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let text = String::deserialize(from)?;
        let plain = text.strip_prefix('#').unwrap_or(&text);
        if plain.is_empty()
            || plain.len() > 24
            || !plain.chars().all(|one| one.is_ascii_alphanumeric())
        {
            return Err(D::Error::custom("not a colour"));
        }
        Ok(Self(text))
    }
}

/// `2026-12-26`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct Day(String);

impl<'de> Deserialize<'de> for Day {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let text = String::deserialize(from)?;
        let shaped = text.len() == 10
            && text.char_indices().all(|(at, one)| match at {
                4 | 7 => one == '-',
                _ => one.is_ascii_digit(),
            });
        if !shaped {
            return Err(D::Error::custom("not a day"));
        }
        Ok(Self(text))
    }
}

/// A field that may be null, but not left out.
fn said<'de, D: Deserializer<'de>, T: Deserialize<'de>>(from: D) -> Result<Option<T>, D::Error> {
    Option::deserialize(from)
}
/// A field that may be left out, null being a word of its own.
#[allow(clippy::option_option)]
fn maybe<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    from: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::deserialize(from).map(Some)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spot {
    id: Name,
    x: Number,
    y: Number,
    width: Length,
    height: Length,
    #[serde(deserialize_with = "said")]
    frame: Option<Name>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Shape {
    Rectangle,
    Diamond,
    Ellipse,
    Arrow,
    Line,
    Freedraw,
    Text,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Fill {
    Hachure,
    CrossHatch,
    Solid,
    Zigzag,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Stroke {
    Solid,
    Dashed,
    Dotted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Head {
    Arrow,
    Bar,
    Dot,
    Circle,
    CircleOutline,
    Triangle,
    TriangleOutline,
    Diamond,
    DiamondOutline,
    CrowfootOne,
    CrowfootMany,
    CrowfootOneOrMany,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Across {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Down {
    Top,
    Middle,
    Bottom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BoundType {
    Arrow,
    Text,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bound {
    id: Name,
    #[serde(rename = "type")]
    kind: BoundType,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Hold {
    element_id: Name,
    focus: Number,
    gap: Number,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fixed: Option<[Number; 2]>,
}

/// A drawing whole. A link, a picture, a lock or a node's own data is one field too many.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Drawing {
    id: Name,
    x: Number,
    y: Number,
    width: Length,
    height: Length,
    #[serde(deserialize_with = "said")]
    frame: Option<Name>,
    #[serde(rename = "type")]
    shape: Shape,
    angle: Number,
    stroke_color: Colour,
    background_color: Colour,
    fill_style: Fill,
    stroke_width: Length,
    stroke_style: Stroke,
    roughness: Length,
    opacity: Length,
    #[serde(deserialize_with = "said")]
    roundness: Option<u8>,
    seed: u32,
    group_ids: Vec<Name>,
    bound: Vec<Bound>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    points: Option<Vec<[Number; 2]>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pressures: Option<Vec<Number>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pieces: Option<u32>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "maybe"
    )]
    start: Option<Option<Hold>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "maybe"
    )]
    end: Option<Option<Hold>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "maybe"
    )]
    start_head: Option<Option<Head>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "maybe"
    )]
    end_head: Option<Option<Head>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    elbow: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    original: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    font_size: Option<Length>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    font_family: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text_align: Option<Across>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    vertical_align: Option<Down>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    line_height: Option<Length>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    auto_resize: Option<bool>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "maybe"
    )]
    container: Option<Option<Name>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Priority {
    None,
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Words {
    title: String,
    notes: String,
    priority: Priority,
    #[serde(deserialize_with = "said")]
    due: Option<Day>,
}

/// The words of a card that change, or those they replace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SomeWords {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    notes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    priority: Option<Priority>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "maybe"
    )]
    due: Option<Option<Day>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CardText {
    title: String,
    notes: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "edit",
    content = "args",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
// Each is named as on the wire.
#[allow(clippy::enum_variant_names)]
pub enum Edit {
    Place {
        canvas_id: Name,
        run: Name,
        seq: u64,
        spots: Vec<Spot>,
    },
    Draw {
        canvas_id: Name,
        run: Name,
        seq: u64,
        drawings: Vec<Drawing>,
    },
    /// A piece of a drawing too long for one word: numbers alone, which the window keeps until the `draw` they are of.
    Points {
        drawing: Name,
        piece: u32,
        points: Vec<[Number; 2]>,
        pressures: Vec<Number>,
    },
    Erase {
        canvas_id: Name,
        run: Name,
        seq: u64,
        ids: Vec<Name>,
    },
    Group {
        canvas_id: Name,
        run: Name,
        seq: u64,
        ids: Vec<Name>,
    },
    Ungroup {
        canvas_id: Name,
        run: Name,
        seq: u64,
        group_id: Name,
    },
    NameGroup {
        canvas_id: Name,
        run: Name,
        seq: u64,
        group_id: Name,
        name: String,
        was: String,
    },
    Note {
        host_id: Name,
        text: String,
    },
    NoteText {
        node_id: Name,
        text: String,
        was: String,
    },
    NoteGone {
        node_id: Name,
        was: String,
    },
    CardAdd {
        node_id: Name,
        card_id: ActId,
        column_id: Name,
        words: Words,
    },
    CardEdit {
        node_id: Name,
        card_id: Name,
        set: SomeWords,
        was: SomeWords,
    },
    CardMove {
        node_id: Name,
        card_id: Name,
        column_id: Name,
        #[serde(deserialize_with = "said")]
        before: Option<Name>,
    },
    CardGone {
        node_id: Name,
        card_id: Name,
        was: CardText,
    },
    /// An issue made of the card. Which repository is the window's to know, from the board: a browser cannot name one.
    CardIssue {
        node_id: Name,
        card_id: Name,
    },
    ColumnAdd {
        node_id: Name,
        column_id: ActId,
        title: String,
    },
    ColumnName {
        node_id: Name,
        column_id: Name,
        title: String,
        was: String,
    },
    ColumnMove {
        node_id: Name,
        column_id: Name,
        #[serde(deserialize_with = "said")]
        before: Option<Name>,
    },
    ColumnGone {
        node_id: Name,
        column_id: Name,
        card_ids: Vec<Name>,
    },
    /// Takes back a delete of this browser's own.
    Undo {
        edit: ActId,
    },
}

fn is_near(points: &[[Number; 2]]) -> bool {
    points
        .iter()
        .flatten()
        .all(|number| number.0.abs() <= DRAWING_MOST)
}

impl Drawing {
    /// Whether any screen draws it at once. Not asked of a `place`: what was saved larger is still moved, and the window
    /// judges the rest of it, as it knows what stands there.
    fn is_drawable(&self) -> bool {
        let size = |length: &Length| length.0.0;
        size(&self.width) <= DRAWING_MOST
            && size(&self.height) <= DRAWING_MOST
            && size(&self.stroke_width) >= STROKE_LEAST
            && self.points.as_deref().is_none_or(is_near)
    }
}

/// The edit `edit` with `args`, when it is one and this browser may.
pub fn judge(edit: &str, args: Value, may: &dyn Fn(Right) -> bool) -> Result<Edit, CallError> {
    if !may(Right::App) {
        return Err(CallError::door("right", "This browser may not do this."));
    }
    let read: Edit =
        serde_json::from_value(json!({ "edit": edit, "args": args })).map_err(|err| CallError {
            kind: "arguments",
            message: err.to_string(),
        })?;
    let drawable = match &read {
        Edit::Draw { drawings, .. } => drawings.iter().all(Drawing::is_drawable),
        Edit::Points { points, .. } => is_near(points),
        _ => true,
    };
    if !drawable {
        return Err(CallError::door(
            "arguments",
            "This drawing is too large, or its lines too thin: 100,000 wide and high at most.",
        ));
    }
    if let Edit::Note { text, .. } | Edit::NoteText { text, .. } = &read
        && text.encode_utf16().count() > NOTE_MOST
    {
        return Err(CallError::door(
            "arguments",
            "A quick note holds 20,000 characters at most.",
        ));
    }
    let fits = match &read {
        Edit::Place { spots, .. } => (1..=ELEMENTS_MOST).contains(&spots.len()),
        Edit::Draw { drawings, .. } => {
            (1..=ELEMENTS_MOST).contains(&drawings.len())
                && drawings
                    .iter()
                    .all(|one| one.pieces.is_none_or(|count| count <= PIECES_MOST))
        }
        Edit::Erase { ids, .. } | Edit::Group { ids, .. } => {
            (1..=ELEMENTS_MOST).contains(&ids.len())
        }
        Edit::Points {
            piece,
            points,
            pressures,
            ..
        } => {
            *piece < PIECES_MOST && points.len() <= PIECE_POINTS && pressures.len() <= PIECE_POINTS
        }
        _ => true,
    };
    if !fits {
        return Err(CallError::door(
            "arguments",
            "It holds too much, or nothing.",
        ));
    }
    Ok(read)
}

#[cfg(test)]
#[path = "edits_tests.rs"]
mod tests;

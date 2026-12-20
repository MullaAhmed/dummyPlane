//! What must not leave this PC in a shared file: keys, tokens, passwords. Known shapes only, so a text is never refused
//! for being long; what is refused is named by where it stands, never repeated.

/// Whether a text holds a secret of a known shape.
pub fn in_text(_text: &str) -> bool {
    todo!()
}

/// The arguments of a command that look like a secret, by their place from 1. Stricter than `in_text`: an option named
/// like a secret counts with any value of its own, and so does a long random word.
pub fn in_args(_args: &[String]) -> Vec<usize> {
    todo!()
}

/// Whether an environment value may travel: empty, under `{tmp}`, or the name of another variable (`${NAME}`).
pub fn env_value_travels(_value: &str) -> bool {
    todo!()
}

/// Whether a text names a place of one PC (`C:\Users\…`, `/home/…`).
pub fn names_a_local_path(_text: &str) -> bool {
    todo!()
}

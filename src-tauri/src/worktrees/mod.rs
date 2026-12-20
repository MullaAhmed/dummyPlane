//! A project's worktrees for the person: which may be offered for removal and why the others may not, the removal they
//! click, and the project's setup commands. Nothing here removes anything by itself.

pub mod commands;
pub mod offer;
pub(crate) mod safe;
pub mod setup;

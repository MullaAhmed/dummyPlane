//! A project's worktrees for the person: which may be offered for removal and why the others may not, the removal they
//! click, the project's setup commands, and the cleanup that runs by itself (`sweep`).

pub mod commands;
pub mod offer;
pub(crate) mod safe;
pub mod setup;
pub mod sweep;

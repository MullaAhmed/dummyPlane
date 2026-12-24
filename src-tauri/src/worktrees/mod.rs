//! A project's worktrees for the person: which may be offered for removal and why the others may not, the removal they
//! click, and the project's setup commands. Nothing here removes anything by itself.

pub mod commands;
pub(crate) mod commits;
#[cfg(test)]
mod keeps_tests;
pub(crate) mod links;
pub mod offer;
#[cfg(test)]
mod review2_tests;
pub(crate) mod safe;
#[cfg(test)]
pub(crate) mod scratch;
pub mod setup;

//! A project's worktrees for the person: which may be offered for removal and why the others may not, the removal they
//! click, the project's setup commands, and the cleanup that runs by itself (`sweep`).

pub mod commands;
pub(crate) mod commits;
pub(crate) mod home;
#[cfg(test)]
mod keeps_tests;
pub(crate) mod links;
pub mod offer;
#[cfg(test)]
mod review2_tests;
pub(crate) mod safe;
#[cfg(test)]
pub(crate) mod scratch;
pub(crate) mod scratch_files;
pub mod setup;
pub mod sweep;

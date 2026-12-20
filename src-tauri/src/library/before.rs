//! The skills that were in `.dummyplane/skills` before the Library: nobody wrote down who made them, and the project's
//! agents already had them. Those of a project this PC knew at the upgrade are approved once (`How::Before`); a project
//! added later waits, like anything from somebody else.

use crate::db::Db;
use crate::error::AppResult;

/// Approves what `project_id` had before, if that was not done yet. A folder that cannot be read now has had its turn:
/// its skills wait.
pub fn settle(_db: &Db, _project_id: &str) -> AppResult<()> {
    todo!()
}

/// Every project still to settle: once, at the first start after the upgrade.
pub fn settle_all(_db: &Db) -> AppResult<()> {
    todo!()
}

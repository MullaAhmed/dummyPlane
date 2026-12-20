-- What the user approved of a project's setup and of its Library (docs/design/library.md). In tables of their own:
-- `set_setting` writes any settings key, so an approval kept there could be written by whatever calls it.

-- One row per content at a place: a file, or one setting of a file. Several stand at once: branches and worktrees
-- differ, and going back to one of them asks nothing.
CREATE TABLE library_approved (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- From the repository's root; empty for what is no file of the project (an installed plugin's version).
  path TEXT NOT NULL,
  -- The setting's place in the file; empty for a whole file.
  entry TEXT NOT NULL,
  digest TEXT NOT NULL,
  -- 'approved' by the user, 'made' by the user in this app, or there 'before' the first day.
  how TEXT NOT NULL CHECK (how IN ('approved', 'made', 'before')),
  approved_at INTEGER NOT NULL,
  -- What it said, to show later what changed; none when it is long, no text, or may hold a secret.
  text TEXT,
  UNIQUE (project_id, path, entry, digest)
);

-- What the user started without: not asked about again, still listed as waiting.
CREATE TABLE library_declined (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  entry TEXT NOT NULL,
  digest TEXT NOT NULL,
  declined_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, path, entry, digest)
) WITHOUT ROWID;

-- The projects this PC had when this came: what they hold is approved once, at the app's first start.
CREATE TABLE library_before (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE
) WITHOUT ROWID;
INSERT INTO library_before (project_id) SELECT id FROM projects;

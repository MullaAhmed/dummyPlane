-- The Library (docs/design/library.md): what the user approved of the items a project shares. In tables of their own:
-- `set_setting` writes any settings key, so an approval kept there could be written by whatever calls it.

-- One row per approved version of an item. Several may stand at once: worktrees can be on other commits.
CREATE TABLE library_approvals (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('plugin', 'skill', 'preset', 'fleet')),
  key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  -- What that version covered, to say later what changed.
  parts_json TEXT NOT NULL,
  -- 'approved' by the user, 'made' by the user in this app, or there 'before' the Library.
  how TEXT NOT NULL CHECK (how IN ('approved', 'made', 'before')),
  approved_at INTEGER NOT NULL,
  UNIQUE (project_id, kind, key, fingerprint)
);

-- What a shared preset's author left out of it (a server's environment values), as the user filled it in. Never shared.
CREATE TABLE library_values (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  preset_key TEXT NOT NULL,
  server TEXT NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (project_id, preset_key, server, name)
);

-- The projects this PC had when the Library came: the skills they already keep are approved once, at the first start.
CREATE TABLE library_before (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE
);
INSERT INTO library_before (project_id) SELECT id FROM projects;

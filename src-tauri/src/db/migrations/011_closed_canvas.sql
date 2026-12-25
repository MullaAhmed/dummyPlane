-- A canvas can be closed and opened again: its row says when, and everything on it
-- stays as it was. NULL is an open one, as every canvas is until now.
ALTER TABLE workspaces ADD COLUMN closed_at INTEGER;

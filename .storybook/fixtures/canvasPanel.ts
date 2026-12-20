/*
 * What the edit panel's stories stand on: what a Claude terminal finds in its folder, and drawn elements.
 */
import type { ClaudeExtensions, ExtensionItem } from "@/ipc/claudeExtensions";

const item = (id: string, description: string, patch: Partial<ExtensionItem> = {}): ExtensionItem => ({ id, name: id, description, source: "user", enabled: true, ...patch });

export function exampleExtensions(): ClaudeExtensions {
  return {
    skills: [
      item("code-review", "Review the current diff for bugs"),
      item("dataviz", "Charts that read as one system", { enabled: false }),
      item("frontend-design", "Guidance for new interfaces", { source: "project" }),
      item("example-index", "Index a codebase into .context", { source: "plugin", plugin: "example-index@example-plugins", fixed: "plugin" }),
      item("release-notes", "Write the notes of a release"),
      item("test-writer", "Write the tests of a change"),
      item("lint-sweep", "Fix lint errors, one kind at a time"),
      item("playbooks", "Read the repo's playbooks"),
      item("sql-review", "Read a migration before it runs"),
      item("security-pass", "Look for the usual holes"),
    ],
    plugins: [item("example-index@example-plugins", "Codebase index", { name: "example-index" }), item("design-kit@example-plugins", "Design review", { name: "design-kit", enabled: false })],
    mcp: [item("dummyplane", "The canvas's own tools", { source: "app", fixed: "own" }), item("docs-search", "Search the docs"), item("playwright", "Drive a browser", { enabled: false })],
    agents: [item("reviewer", "Reviews a change", { source: "project" }), item("explorer", "Sweeps the code")],
  };
}

/** What the panel asks of Claude's setup: its lists and its defaults. */
export const claudeAnswers = () => ({ claude_extensions: exampleExtensions(), claude_launch_defaults: { model: "opus", effort: "high" } });

/** A drawn element as the panel reads it: its type and its colours. */
export const drawn = (type: string, patch: Record<string, unknown> = {}) =>
  ({ id: `el-${type}`, type, isDeleted: false, strokeColor: "#1e1e1e", backgroundColor: "transparent", roughness: 1, roundness: null, elbowed: false, x: 0, y: 0, width: 100, height: 60, ...patch }) as never;

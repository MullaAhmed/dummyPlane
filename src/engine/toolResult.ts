/**
 * A step's result, read for the view: whether it failed, and what there is to see when the step is opened. Shapes differ
 * by tool and by provider, so everything comes in as `unknown`.
 */

export type StepDetail =
  /** `output` is null while, or when, the command printed nothing. */
  | { kind: "command"; command: string; output: string | null }
  /** A file that was read: its lines without number prefixes. `startLine` is null when it was read from the top and whole. */
  | { kind: "file"; path: string; startLine: number | null; lines: string[] }
  /** A search: what matched, under its file. A plain file list has no `matches`. */
  | { kind: "matches"; files: { path: string; matches: { line: number | null; column: number | null; text: string }[] }[] }
  | { kind: "text"; text: string };

/**
 * `result` is a command's `{ exitCode?, output? }`, or the value a tool returned. An exit code outranks what the output
 * says, and an outer error mark outranks an answer inside that reports success.
 */
export function failed(_result: unknown): boolean {
  throw new Error("failed is not written yet");
}

/**
 * `step` is the engine's turn item. A `command_execution` has its line in `input` and what it printed in `output`; a
 * `file_search` is given its `results` as `output`. Null: nothing to open.
 */
export function detailOf(_step: { type: string; input?: unknown; output?: unknown }): StepDetail | null {
  throw new Error("detailOf is not written yet");
}

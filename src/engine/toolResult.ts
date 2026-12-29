/*
 * Parts copied from upstream v0.1.16, packages/shared/src/toolOutput.ts and
 * packages/client-runtime/src/work-log/itemDetail.ts, shortened and changed.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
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

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : undefined);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** How deep, how wide and how long an answer is looked through: a huge one costs no more. */
const MAX_DEPTH = 4;
const MAX_BLOCKS = 32;
const MAX_PARSED = 16_384;
/** Exit marks print last, so the end of a long output is read as well as its head. */
const READ_OF_OUTPUT = 32_768;

const FAILURE_WORDS =
  /file not found|no files found|enoent|no such file|commandnotfoundexception|command not found|is not recognized as the name of a cmdlet|a parameter cannot be found that matches parameter name|exit(?:ed)? with exit code\s+[1-9]\d*|exit code\s*[:\s]\s*[1-9]\d*\b/i;

/** Some providers report completion though the command's own words say it failed. */
const saysFailed = (text: string) =>
  FAILURE_WORDS.test(text) || (/cannot find path/i.test(text) && /because it does not exist/i.test(text)) || (/is not recognized/i.test(text) && /the term '/i.test(text));

/** A tool server's own error mark, on the answer or on one wrapped inside it. */
function marked(value: unknown, depth: number): boolean {
  if (depth > MAX_DEPTH) return false;
  if (typeof value === "string") return value.length <= MAX_PARSED && /^\s*[[{]/.test(value) && marked(parse(value), depth + 1);
  if (Array.isArray(value)) return value.slice(0, MAX_BLOCKS).some((block) => marked(rec(block)?.text ?? block, depth + 1));
  const answer = rec(value);
  if (!answer) return false;
  if (answer.isError === true || answer.is_error === true || answer._tag === "OrchestratorMcpFailure") return true;
  if (answer.error !== undefined && answer.error !== null && answer.error !== false && answer.error !== "") return true;
  return marked(answer.structuredContent ?? answer.content ?? ("t3McpApp" in answer ? answer.result : undefined), depth + 1);
}

/**
 * `result` is a command's `{ exitCode?, output? }`, or the value a tool returned. An exit code outranks what the output
 * says, and an outer error mark outranks an answer inside that reports success.
 */
export function failed(result: unknown): boolean {
  const command = rec(result);
  const code = num(command?.exitCode);
  if (code !== undefined) return code !== 0;
  if (command?.outputIndicatesFailure === true) return true;
  // Only a command's output is read for words: a file that was read may well speak of errors.
  const printed = str(command?.output);
  if (printed !== undefined && (saysFailed(printed.slice(0, READ_OF_OUTPUT)) || saysFailed(printed.slice(-READ_OF_OUTPUT)))) return true;
  return marked(result, 0);
}

/** A value as indented JSON; null when there is nothing in it. */
function jsonOf(value: unknown): string | null {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return null;
  const json = JSON.stringify(value, null, 2);
  return json === undefined || json === "{}" || json === "[]" ? null : json;
}

/** The words of an answer, out of the envelopes providers wrap them in; null when it is data rather than words. */
function textOf(value: unknown, depth = 0): string | null {
  if (depth > MAX_DEPTH) return null;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const parts = value.map((block) => textOf(block, depth + 1));
    return parts.every((part) => part !== null) ? parts.filter((part) => part !== "").join("\n") : null;
  }
  const block = rec(value);
  if (!block) return null;
  if (block.type === "text" && typeof block.text === "string") return block.text;
  if (block.type === "content") return textOf(block.content, depth + 1);
  // Never the picture's own bytes.
  if (block.type === "image") return "[image]";
  if (block.type === "resource_link") return str(block.uri) ?? null;
  if (block.type === "resource") return str(rec(block.resource)?.text) ?? str(rec(block.resource)?.uri) ?? null;
  const keys = Object.keys(block).filter((key) => key !== "isError" && key !== "is_error" && key !== "_meta");
  if (keys.length === 1 && keys[0] === "content") return textOf(block.content, depth + 1);
  if (keys.length === 2 && keys.includes("content") && keys.includes("structuredContent")) {
    // Sent twice, as words and as data: shown once.
    const words = textOf(block.content, depth + 1);
    const images = list(block.content).filter((part) => rec(part)?.type === "image");
    const data = jsonOf(block.structuredContent);
    return data !== null && (images.length > 0 || !words?.trim()) ? [data, ...images.map(() => "[image]")].join("\n") : words;
  }
  return null;
}

function textDetail(value: unknown): StepDetail | null {
  if (value === undefined || value === null) return null;
  const words = textOf(value);
  if (words === null) {
    const data = jsonOf(value);
    return data === null ? null : { kind: "text", text: data };
  }
  if (!words.trim()) return null;
  // Indented only when parsing loses nothing: a long number would come out changed.
  const data = /^\s*[[{]/.test(words) ? parse(words) : undefined;
  return { kind: "text", text: data !== undefined && JSON.stringify(data) === words.trim() ? JSON.stringify(data, null, 2) : words };
}

function splitLines(text: string, count?: number): string[] {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "" && lines.length !== count) lines.pop();
  return lines;
}

const NUMBERED = /^ *(\d+) *[\t→](.*)$/;
const REMINDER = /\s*<system-reminder>[\s\S]*<\/system-reminder>\s*$/;

/** A read is told by its answer alone: a `file` of its own, or lines numbered one after the other. */
function fileRead(input: Rec | undefined, output: unknown): StepDetail | null {
  const bounded = num(input?.limit) !== undefined;
  const answer = rec(output);
  const file = answer?.type === "text" ? rec(answer.file) : undefined;
  if (file && typeof file.filePath === "string" && typeof file.content === "string") {
    const start = num(file.startLine) ?? 1;
    const total = num(file.totalLines);
    const lines = splitLines(file.content, num(file.numLines));
    const partial = lines.length > 0 && (start > 1 || (total === undefined ? bounded : lines.length < total));
    return { kind: "file", path: file.filePath, startLine: partial ? start : null, lines };
  }
  const path = str(input?.file_path);
  const text = path === undefined ? null : textOf(output);
  if (path === undefined || text === null) return null;
  const numbered = splitLines(text.replace(REMINDER, ""));
  const first = Number(NUMBERED.exec(numbered[0] ?? "")?.[1]);
  const lines: string[] = [];
  for (const line of numbered) {
    const match = NUMBERED.exec(line);
    if (!match || Number(match[1]) !== first + lines.length) return null;
    lines.push(match[2]);
  }
  return lines.length === 0 ? null : { kind: "file", path, startLine: first > 1 || bounded ? first : null, lines };
}

/**
 * What Claude's own searches answer (Glob, Grep): the names of the files, or the lines found, each after its file's name.
 * Null for any other answer: a tool of someone's may have a `filenames` of its own.
 */
function searchAnswer(output: unknown): StepDetail | null {
  const answer = rec(output);
  if (!answer || !Array.isArray(answer.filenames) || num(answer.numFiles) === undefined) return null;
  if (str(answer.content)?.trim()) return { kind: "text", text: answer.content as string };
  const files = answer.filenames.filter((name): name is string => typeof name === "string");
  return { kind: "matches", files: files.map((path) => ({ path, matches: [] })) };
}

function matchesOf(results: unknown): StepDetail | null {
  const files = new Map<string, { line: number | null; column: number | null; text: string }[]>();
  for (const each of list(results)) {
    const result = rec(each);
    const path = str(result?.fileName);
    if (!result || path === undefined) continue;
    let matches = files.get(path);
    if (!matches) files.set(path, (matches = []));
    const line = num(result.line);
    const text = str(result.preview)?.trimEnd() ?? "";
    if (line !== undefined || text) matches.push({ line: line ?? null, column: num(result.column) ?? null, text });
  }
  return files.size === 0 ? null : { kind: "matches", files: Array.from(files, ([path, matches]) => ({ path, matches })) };
}

const webText = (results: unknown) =>
  list(results)
    .map((each) => {
      const result = rec(each);
      const title = str(result?.title)?.trim();
      const url = str(result?.url);
      return [title || url, title ? url : undefined, str(result?.snippet)?.trim()].filter(Boolean).join("\n");
    })
    .join("\n\n");

/**
 * `step` is the engine's turn item. A `command_execution` has its line in `input` and what it printed in `output`; a
 * `file_search` or `web_search` is given its `results` as `output`. Null: nothing to open.
 */
export function detailOf(step: { type: string; input?: unknown; output?: unknown }): StepDetail | null {
  const { type, input, output } = step;
  if (type === "command_execution") {
    const command = str(input) ?? "";
    const printed = str(output)?.trim() ? (output as string) : null;
    return command || printed !== null ? { kind: "command", command, output: printed } : null;
  }
  if (type === "file_search") return matchesOf(output);
  if (type === "web_search") return textDetail(webText(output));
  // A tool with a view of its own wraps its result: the result is what there is to read.
  const app = rec(output);
  const inner = app && "t3McpApp" in app && "result" in app ? app.result : output;
  const value = inner === output ? output : (rec(inner)?.structuredContent ?? rec(inner)?.content ?? inner);
  return fileRead(rec(input), value) ?? searchAnswer(value) ?? textDetail(value);
}

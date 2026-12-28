/**
 * The files an agent's text names. Its words are data: a name opens only a file inside `folder` (a chat's), and nothing
 * with a scheme of its own (`file:`, `vscode:`), on another machine (`\\host\share`) or up out of the folder is one.
 */
export interface NamedPath {
  /** From the folder, with forward slashes. */
  path: string;
  line?: number;
}

/** `:12`, `:12:3`, `:12-20`, `#L12`, `#L12-L20`: where in the file. */
const PLACE = /(?::(\d{1,7})(?::\d+)?(?:-\d+)?|#L(\d{1,7})(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/;
const DRIVE = /^[a-z]:[\\/]/i;
/** Files known by a name without a dot. */
const DOTLESS = new Set(["dockerfile", "license", "makefile", "readme", "justfile", "procfile", "gemfile", "codeowners"]);

const parts = (path: string) => path.split(/[\\/]+/).filter(Boolean);

function inFolder(raw: string, folder: string): NamedPath | null {
  const place = PLACE.exec(raw);
  let name = place ? raw.slice(0, -place[0].length) : raw.replace(/[?#].*$/, "");
  const line = Number(place?.[1] ?? place?.[2] ?? 0) || undefined;
  if (!name || !folder || /[\u0000-\u001f\u007f]/.test(name) || /^[\\/]{2}/.test(name)) return null;
  const home = parts(folder);
  // Windows paths name one file in any case.
  const alike = DRIVE.test(folder) ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase() : (a: string, b: string) => a === b;
  if (DRIVE.test(name) || name.startsWith("/")) {
    const whole = parts(name);
    if (name.startsWith("/") !== folder.startsWith("/") || !home.every((part, i) => whole[i] !== undefined && alike(part, whole[i]))) return null;
    name = whole.slice(home.length).join("/");
  } else if (name.startsWith("\\")) return null;
  const inside: string[] = [];
  for (const part of parts(name)) {
    if (part === ".") continue;
    if (part !== "..") inside.push(part);
    else if (inside.pop() === undefined) return null;
  }
  // What is left with a colon is a scheme, a drive or a stream of a file (`a.txt:hidden`): none is a file's name here.
  if (inside.length === 0 || inside.some((part) => part.includes(":"))) return null;
  const last = inside[inside.length - 1];
  if (/[\\/]$/.test(name) || (!/[^.]\.\w+$|^\.\w/.test(last) && !DOTLESS.has(last.toLowerCase()))) return null;
  return { path: inside.join("/"), ...(line ? { line } : {}) };
}

/** The file a link leads to: `[the guard](src/auth/guard.ts#L7)`. */
export function fileOfLink(target: string, folder: string): NamedPath | null {
  let name = target.trim();
  try {
    name = decodeURIComponent(name);
  } catch {
    // A stray % stays as it is.
  }
  return inFolder(name, folder);
}

/**
 * The file code names: `src/auth/guard.ts:7`. Code holds words, commands and addresses too, so it must look like a path,
 * with a folder or a line, as the Chat view asks.
 */
export function fileInCode(code: string, folder: string): NamedPath | null {
  if (code.length > 400 || /[\s<>*{}$&'",!%?=()|;`]/.test(code)) return null;
  const place = PLACE.test(code);
  const name = code.replace(PLACE, "");
  if (!place && !/[\\/]/.test(name)) return null;
  // `example.com/a.html` is an address without its scheme.
  if (/^[\w-]+(?:\.[\w-]+)+\//.test(name)) return null;
  // `lib/v1.2.3`: a version, not a kind of file.
  if (/\.\d+$/.test(name)) return null;
  return inFolder(code, folder);
}

// Every name the page's own files use is there. The build says nothing of one that is not: the page then stops as that part
// is drawn (two changes joined, one of which had renamed what the other used). The overrides, and, where upstream's files are
// checked out, each of them with its patches on.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const ROOT = join(__dirname, "..").replaceAll("\\", "/");
const UPSTREAM = `${ROOT}/vendor/t3code`;
const { patches } = JSON.parse(readFileSync(`${ROOT}/t3/manifest.json`, "utf8")) as { patches: Record<string, { edits?: [string, string][] }> };

/** "Cannot find name", with a suggestion or not, of a namespace, and in a shorthand. */
const NO_SUCH_NAME = new Set([2304, 2552, 2503, 18004]);
/** The bundler's and Node's, which no import brings. */
const GIVEN = /'(process|require|React|NodeJS|Buffer|global|__[A-Z_]+__)'/;

function sources(): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of readdirSync(`${ROOT}/src/t3-overrides`, { recursive: true, encoding: "utf8" })) {
    const path = `${ROOT}/src/t3-overrides/${name.replaceAll("\\", "/")}`;
    if (/(?<!\.test|\.d)\.tsx?$/.test(path)) files.set(path, readFileSync(path, "utf8"));
  }
  for (const [name, { edits = [] }] of Object.entries(patches)) {
    const path = `${UPSTREAM}/${name}`;
    if (!/\.tsx?$/.test(name) || !existsSync(path)) continue;
    files.set(path, edits.reduce((text, [from, to]) => text.replace(from, () => to), readFileSync(path, "utf8").replaceAll("\r\n", "\n")));
  }
  return files;
}

it("uses no name that nothing brings in", { timeout: 120_000 }, () => {
  const files = sources();
  expect(files.size).toBeGreaterThan(5);
  const options: ts.CompilerOptions = { noResolve: true, lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"], jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [], skipLibCheck: true, noEmit: true };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, ...rest) => {
    const text = files.get(name.replaceAll("\\", "/"));
    return text === undefined ? read(name, version, ...rest) : ts.createSourceFile(name, text, version, true);
  };
  const program = ts.createProgram([...files.keys()], options, host);
  const missing = [...files.keys()].flatMap((path) =>
    program
      .getSemanticDiagnostics(program.getSourceFile(path))
      .filter(({ code }) => NO_SUCH_NAME.has(code))
      .map(({ messageText }) => `${path.slice(ROOT.length + 1)}: ${ts.flattenDiagnosticMessageText(messageText, " ")}`)
      .filter((said) => !GIVEN.test(said)),
  );
  expect(missing).toEqual([]);
});

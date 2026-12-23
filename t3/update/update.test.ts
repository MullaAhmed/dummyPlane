// t3/update.mjs's parts, on a made-up upstream: a tiny git repository with two tags, made-up releases and contracts.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error plain ES modules without types
import { patchJsonText } from "./json.mjs";
// @ts-expect-error plain ES modules without types
import { reapplyEdits, reapplyPatch, reviewOverrides } from "./merge.mjs";
// @ts-expect-error plain ES modules without types
import { applyEdits } from "../edits.mjs";
// @ts-expect-error plain ES modules without types
import { diffProtocol, readProtocol, suggestClass, unionMembers } from "./protocol.mjs";
// @ts-expect-error plain ES modules without types
import { archiveNameAt, chooseRelease, compareVersions, parseSums, releasesBetween, TAR, tarGzUnpackedSize } from "./release.mjs";
// @ts-expect-error plain ES modules without types
import { entriesToReview, inert, splitNotes } from "./report.mjs";

const dirs: string[] = [];
const scratch = () => {
  const d = mkdtempSync(join(tmpdir(), "t3-update-test-"));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, ...a: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false", ...a], { cwd, encoding: "utf8" }).trim();

/** A made-up upstream: v1 and v2 of three files. */
function upstream() {
  const root = scratch();
  const repo = join(root, "upstream");
  mkdirSync(join(repo, "app"), { recursive: true });
  git(root, "init", "-q", "-b", "main", repo);
  const lines = (n: number, change?: [number, string]) => Array.from({ length: n }, (_, i) => (change && change[0] === i ? change[1] : `line ${i}`)).join("\n") + "\n";
  writeFileSync(join(repo, "app", "a.ts"), lines(20));
  writeFileSync(join(repo, "app", "b.ts"), lines(20));
  writeFileSync(join(repo, "app", "same.ts"), "same\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "v1");
  git(repo, "tag", "v1");
  const v1 = git(repo, "rev-parse", "HEAD");
  // v2: a.ts changes far from where our patch is, b.ts changes on the very line our patch changes.
  writeFileSync(join(repo, "app", "a.ts"), lines(20, [18, "upstream changed 18"]));
  writeFileSync(join(repo, "app", "b.ts"), lines(20, [2, "upstream changed 2"]));
  git(repo, "commit", "-q", "-am", "v2");
  git(repo, "tag", "v2");
  const v2 = git(repo, "rev-parse", "HEAD");
  return { repo, v1, v2, lines };
}

/** A patch of one file made against v1. */
function patchOf(repo: string, v1: string, file: string, line: number, text: string) {
  const work = join(repo, "..", `work-${file.replace(/\W/g, "")}-${line}`);
  git(repo, "worktree", "add", "-q", "--detach", work, v1);
  const body = execFileSync("git", ["-C", work, "show", `${v1}:${file}`], { encoding: "utf8" }).split("\n");
  body[line] = text;
  writeFileSync(join(work, file), body.join("\n"));
  return git(work, "diff", "--full-index") + "\n";
}

describe("patches, 3-way", () => {
  const { repo, v1, v2 } = upstream();

  it("re-applies a patch whose file changed elsewhere, and the new patch is written against v2", () => {
    const r = reapplyPatch(repo, v1, v2, patchOf(repo, v1, "app/a.ts", 3, "ours 3"));
    expect(r.state).toBe("clean");
    expect(r.patch).toContain("+ours 3");
    expect(r.patch).toContain(`index ${git(repo, "rev-parse", `${v2}:app/a.ts`)}`);
  });

  it("lists a conflict where upstream changed the same line, with the markers", () => {
    const r = reapplyPatch(repo, v1, v2, patchOf(repo, v1, "app/b.ts", 2, "ours 2"));
    expect(r.state).toBe("conflict");
    expect(r.conflicts).toEqual(["app/b.ts"]);
    expect(r.conflicted).toContain("<<<<<<<");
  });

  it("keeps a patch whose file upstream did not touch", () => {
    const r = reapplyPatch(repo, v1, v2, patchOf(repo, v1, "app/same.ts", 0, "ours"));
    expect(r.state).toBe("unchanged");
  });

  it("says a patch that does not apply to its own base is broken", () => {
    const r = reapplyPatch(repo, v1, v2, patchOf(repo, v1, "app/a.ts", 4, "x").replace(/-line 4/, "-not there"));
    expect(r.state).toBe("broken");
  });
});

describe("patches kept as edits (t3/manifest.json, as the build applies them)", () => {
  const { repo, v1, v2 } = upstream();
  const blob = (c: string, f: string) => git(repo, "rev-parse", `${c}:${f}`);

  it("re-applies edits on a file upstream changed elsewhere, and gives the file's new blob", () => {
    const r = reapplyEdits(repo, v1, v2, "app/a.ts", [["line 3\n", "ours 3\n"]]);
    expect(r.state).toBe("clean");
    expect(r.blob).toBe(blob(v2, "app/a.ts"));
  });

  it("lists, never drops, an edit whose find upstream changed, beside the edits that still fit", () => {
    const r = reapplyEdits(repo, v1, v2, "app/b.ts", [["line 1\n", "ours 1\n"], ["line 2\n", "ours 2\n"]]);
    expect(r.state).toBe("conflict");
    expect(r.misfits).toEqual([{ index: 1, find: "line 2\n", twice: false }]);
  });

  it("says an edit there twice does not fit, as the build would refuse it", () => {
    expect(applyEdits("x\nx\n", [["x", "y"]]).ok).toBe(false);
    const r = reapplyEdits(repo, v1, v2, "app/b.ts", [["line", "row"]]);
    expect(r.state).toBe("broken");
  });

  it("keeps edits on a file upstream did not touch, and says a file that is gone", () => {
    expect(reapplyEdits(repo, v1, v2, "app/same.ts", [["same", "ours"]]).state).toBe("unchanged");
    expect(reapplyEdits(repo, v1, v2, "app/gone.ts", [["x", "y"]]).state).toBe("gone");
  });
});

describe("overrides", () => {
  const { repo, v1, v2 } = upstream();
  const blob = (c: string, f: string) => git(repo, "rev-parse", `${c}:${f}`);

  it("lists an override whose upstream file changed, with that file's upstream diff", () => {
    const out = reviewOverrides(repo, { "app/a.ts": { upstreamBlob: blob(v1, "app/a.ts"), why: "ours" }, "app/same.ts": { upstreamBlob: blob(v1, "app/same.ts") }, "app/gone.ts": { upstreamBlob: blob(v1, "app/a.ts") } }, v1, v2);
    expect(out.map((o: { state: string }) => o.state)).toEqual(["changed", "unchanged", "gone"]);
    expect(out[0].diff).toContain("+upstream changed 18");
    expect(out[0].diff).toContain("a/app/a.ts");
    expect(out[0].to).toBe(blob(v2, "app/a.ts"));
  });
});

describe("releases", () => {
  const releases = [
    { tag_name: "v0.2.1-nightly.20270101.1", prerelease: true, draft: false, body: "" },
    { tag_name: "v0.2.0", prerelease: false, draft: false, body: "B" },
    { tag_name: "v0.3.0", prerelease: false, draft: true, body: "" },
    { tag_name: "v0.1.10", prerelease: false, draft: false, body: "A" },
    { tag_name: "v0.1.9", prerelease: false, draft: false, body: "" },
  ];

  it("takes the newest stable release when none is named, never a nightly or a draft", () => {
    const c = chooseRelease(releases, undefined, "0.1.9");
    expect([c.version, c.nightly, c.newer]).toEqual(["0.2.0", false, true]);
  });

  it("takes a nightly only when it is named", () => {
    expect(chooseRelease(releases, "0.2.1-nightly.20270101.1", "0.2.0").nightly).toBe(true);
    expect(() => chooseRelease(releases, "v0.3.0", "0.2.0")).toThrow(/no published release/);
  });

  it("orders versions as numbers, a nightly below its release", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBeGreaterThan(0);
    expect(compareVersions("0.2.1-nightly.1", "0.2.1")).toBeLessThan(0);
    expect(releasesBetween(releases, "v0.1.9", "v0.2.0").map((r: { tag_name: string }) => r.tag_name)).toEqual(["v0.1.10", "v0.2.0"]);
  });

  it("reads SHA256SUMS and names the archive at the new version", () => {
    expect(parseSums(`${"a".repeat(64)}  t3-1.zip\n${"b".repeat(64)} *t3-2.tar.gz\n`)).toEqual({ "t3-1.zip": "a".repeat(64), "t3-2.tar.gz": "b".repeat(64) });
    expect(archiveNameAt("t3-0.1.16-win32-x64.zip", "0.1.16", "0.1.17")).toBe("t3-0.1.17-win32-x64.zip");
  });

  it("sums what a .tar.gz unpacks to", async () => {
    const d = scratch();
    mkdirSync(join(d, "in", "sub"), { recursive: true });
    writeFileSync(join(d, "in", "one"), "x".repeat(1000));
    writeFileSync(join(d, "in", "sub", "two"), "y".repeat(70_000));
    execFileSync(TAR, ["-czf", "a.tar.gz", "-C", "in", "."], { cwd: d });
    expect(await tarGzUnpackedSize(join(d, "a.tar.gz"))).toBe(71_000);
  });
});

describe("the pin's JSON", () => {
  it("changes only the values, in the file's own layout", () => {
    const text = '{\n  "version": "1",\n  "roots": ["a", "b"],\n  "p": { "n": 2, "m": 3 },\n  "b": {\n    "w": { "sha256": "old1" },\n    "m": { "sha256": "old2" }\n  }\n}\n';
    const before = JSON.parse(text);
    const after = structuredClone(before);
    after.version = "2";
    after.p.m = 4;
    after.b.m.sha256 = "new2";
    expect(patchJsonText(text, before, after)).toBe(text.replace('"1"', '"2"').replace('"m": 3', '"m": 4').replace("old2", "new2"));
  });
});

describe("the protocol, from contracts", () => {
  const contracts = (extra: { method?: string; field?: string; command?: string }) =>
    new Map([
      [
        "rpc.ts",
        `export const WS_METHODS = {\n  serverGetConfig: "server.getConfig",\n${extra.method ? `  newThing: "${extra.method}",\n` : ""}} as const;\n` +
          `const WsServerGetConfigRpc = Rpc.make(WS_METHODS.serverGetConfig, {\n  payload: ConfigInput,\n});\n` +
          (extra.method ? `const WsNew = Rpc.make(WS_METHODS.newThing, { payload: Schema.Struct({ runtimeMode: RuntimeMode }) });\n` : ""),
      ],
      ["config.ts", `export const ConfigInput = Schema.Struct({\n  cwd: Schema.String,${extra.field ? `\n  ${extra.field}: Schema.String,` : ""}\n});\n`],
      [
        "orchestrationV2.ts",
        `export const ORCHESTRATION_V2_WS_METHODS = {\n  dispatchCommand: "orchestration.dispatchCommand",\n} as const;\n` +
          `export const OrchestrationV2Command = Schema.Union([\n  Schema.Struct({\n    type: Schema.Literal("thread.stop"),\n    threadId: ThreadId,\n  }),\n${extra.command ? `  Schema.Struct({\n    type: Schema.Literal("${extra.command}"),\n  }),\n` : ""}]);\n` +
          `export const OrchestrationV2DomainEvent = Schema.Union([\n  Schema.Struct({\n    type: Schema.Literals(["thread.archived", "thread.pinned"]),\n  }),\n]);\n`,
      ],
      ["settings.ts", `export const ServerSettings = Schema.Struct({\n  // a comment\n  enableX: Schema.Boolean,\n${extra.field ? "  enableY: Schema.Boolean,\n" : ""}});\n`],
      ["auth.ts", `export const AuthOrchestrationReadScope = "orchestration:read" as const;\n`],
      ["environment.ts", "export const ORCHESTRATION_PROTOCOL_VERSION = 2;\n"],
    ]);

  it("finds new methods, commands, settings keys, and a method whose payload schema changed", () => {
    const d = diffProtocol(readProtocol(contracts({})), readProtocol(contracts({ method: "widgets.create", field: "home", command: "thread.nap" })));
    expect(d.rpc.added).toEqual(["widgets.create"]);
    expect(d.rpc.changed.map((c: { name: string; via: string[] }) => [c.name, c.via])).toEqual([["server.getConfig", ["ConfigInput"]]]);
    expect(d.commands.added).toEqual(["thread.nap"]);
    expect(d.settings.added).toEqual(["server.enableY"]);
    expect(d.events.added).toEqual([]);
  });

  it("reads every type of a union member that lists several", () => {
    const p = readProtocol(contracts({}));
    expect(Object.keys(p.events).sort()).toEqual(["thread.archived", "thread.pinned"]);
    expect(unionMembers("export const U = Schema.Union([\n  A,\n  Schema.Struct({ x: f(1, 2) }),\n]);", "U")).toEqual(["A", "Schema.Struct({ x: f(1, 2) })"]);
  });

  it("ignores a change of comment", () => {
    const a = contracts({});
    const b = new Map(a);
    b.set("config.ts", `${a.get("config.ts")}`.replace("cwd:", "/* where */ cwd:"));
    expect(diffProtocol(readProtocol(a), readProtocol(b)).rpc.changed).toEqual([]);
  });

  it("suggests a class for a new tag, with why, and never more than a suggestion", () => {
    const gate = { rpc: { "device.list": "refuse", "device.open": "refuse", "server.getConfig": "pass" }, commands: { "thread.stop": "gate" } };
    expect(suggestClass("rpc", "device.reboot", gate, {}, null).class).toBe("refuse");
    expect(suggestClass("rpc", "widgets.create", gate, { own: "Schema.Struct({runtimeMode:RuntimeMode})" }, null)).toMatchObject({ class: "gate" });
    expect(suggestClass("rpc", "secrets.store", gate, { guardedScope: "settings:write" }, ["orchestration:read"])).toMatchObject({ class: "refuse" });
    expect(suggestClass("rpc", "widgets.list", gate, {}, null).class).toBe("pass");
  });
});

describe("the report's upstream text", () => {
  it("is inert: no fences, tags, links or mentions", () => {
    expect(inert("```\n<img src=x onerror=1> [x](https://e.example) @someone https://e.example/a")).toBe("'''\n [x] someone <link>");
  });

  it("splits the highlights from the full list and picks the lines to review", () => {
    const { highlights, entries } = splitNotes("**v1**\n\n- Voice notes.\n\n<details>\n* fix(server): auth tokens expire by @a in https://x/1\n* fix(mobile): colours by @b in https://x/2\n</details>");
    expect(highlights).toContain("Voice notes");
    expect(entries).toEqual(["fix(server): auth tokens expire", "fix(mobile): colours"]);
    expect(entriesToReview(entries)).toEqual(["fix(server): auth tokens expire"]);
  });
});

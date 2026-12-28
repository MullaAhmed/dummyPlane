/**
 * The page's own rules as our patches leave them, run on the vendored files themselves where the page's source is synced (`node
 * t3/sync.mjs`); without it they are skipped, and the build still refuses a patch that does not fit.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { applyEdits } from "./edits.mjs";

const VENDOR = resolve(__dirname, "../vendor/t3code");
const synced = existsSync(VENDOR);
const { patches } = JSON.parse(readFileSync(resolve(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const folder = mkdtempSync(join(tmpdir(), "dp-page-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** A file of the page's as the build reads it. */
function patched(file: string): string {
  const applied = applyEdits(readFileSync(join(VENDOR, file), "utf8"), patches[file]?.edits ?? []);
  if (!applied.ok) throw new Error(`${file}: a patch does not fit`);
  return applied.code!;
}

describe.skipIf(!synced)("the page's answers to a question", () => {
  const load = async () => {
    const at = join(folder, "pendingUserInput.ts");
    writeFileSync(at, patched("packages/client-runtime/src/state/pendingUserInput.ts"));
    return (await import(/* @vite-ignore */ pathToFileURL(at).href)) as typeof import("../src/engine/ported/pendingUserInput");
  };
  const one = { id: "form", options: [{ label: "Replace" }, { label: "Keep" }] };
  const several = { id: "ways", options: [{ label: "Email" }, { label: "Passkey" }], multiSelect: true };

  it("are not whole while a question where several may be picked has none", async () => {
    const { buildPendingUserInputAnswers } = await load();
    const first = { form: { selectedOptionValues: ["Keep"] } };
    expect(buildPendingUserInputAnswers([one, several], first)).toBeNull();
    expect(buildPendingUserInputAnswers([one, several], { ...first, ways: { selectedOptionValues: ["Email"] } })).toEqual({ form: "Keep", ways: ["Email"] });
    expect(buildPendingUserInputAnswers([one, several], { ...first, ways: { customAnswer: "None of them" } })).toEqual({ form: "Keep", ways: "None of them" });
  });

  it("may leave out what the asker said is not needed", async () => {
    const { buildPendingUserInputAnswers } = await load();
    expect(buildPendingUserInputAnswers([{ ...several, required: false }], {})).toEqual({ ways: [] });
  });
});

describe.skipIf(!synced)("the engine out of reach", () => {
  it("is never said to be dummyPlane on dummyPlane", () => {
    const headlines = patched("packages/client-runtime/src/connection/diagnosis.ts");
    expect(headlines).toContain('msg("The engine did not answer")');
    expect(headlines).not.toMatch(/msg`T3 Code on \$\{\{ host \}\} (?:did not answer|did not accept this device`|sent an)/);
  });

  it("is said by the app's band alone while it stands, and Retry now tries the engine too", () => {
    const band = patched("apps/web/src/components/chat/useSystemComposerBanners.tsx");
    expect(band).toMatch(/const showUnavailableBanner =\s+!dpEngineSaid &&/);
    expect(band).toMatch(/onClick=\{\(\) => \{\s+dpRetryEngine\(\);\s+void handleReconnect/);
  });
});

// The page keeps what a component read until what it read with changes (its compiler): the question of going back asks
// the app with the question itself, or it would keep the first answer a chat ever had.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const { patches } = JSON.parse(readFileSync(new URL("./manifest.json", import.meta.url), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };

it("asks why the files are not offered with the question as it stands open, each time it opens", () => {
  const put = patches["apps/web/src/components/chat/ChatOverlayHosts.tsx"]!.edits.map(([, after]) => after).join("\n");
  expect(put).toMatch(/noRestore\?\.\(parseScopedThreadKey\(props\.threadKey\)\?\.threadId \?\? "", pending\)/);
});

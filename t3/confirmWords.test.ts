// A confirm of the Chat view's says what it does on its button, as the app's dialogs do, not "Confirm".
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const edits: [string, string][] = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/components/ConfirmDialogHost.tsx"]?.edits ?? [];
const put = edits.map(([, to]) => to).join("\n");
/** The page's rule, as the patch writes it. */
const act = (title: string) => {
  const rule = new RegExp(/const dpVerb = \/(.*)\/i\.exec/.exec(put)![1]!, "i");
  const verb = rule.exec(title)?.[1];
  return verb ? verb.charAt(0).toUpperCase() + verb.slice(1) : "Confirm";
};

it("names the act by the question's verb", () => {
  expect(act("Restore default settings?")).toBe("Restore");
  expect(act('Delete chat "Sign-in"?')).toBe("Delete");
  expect(act('Archive thread "Sign-in"?')).toBe("Archive");
  expect(act("Permanently delete native ACP session 4?")).toBe("Delete");
  expect(act("Remove the downloaded Antigravity runtime from this PC?")).toBe("Remove");
  expect(act("Sign out of Claude on this PC?")).toBe("Sign out");
  expect(act("Send SIGKILL to process 42? This cannot be handled by the process.")).toBe("Send SIGKILL");
});

it("keeps the page's word where the question gives none", () => {
  expect(act("Confirm action")).toBe("Confirm");
  expect(act("The previous request may already be running. Allow another send?")).toBe("Confirm");
});

it("puts it on both of the dialog's buttons", () => {
  expect(put.match(/\{dpAct \?\? <T>Confirm<\/T>\}/g)).toHaveLength(2);
});

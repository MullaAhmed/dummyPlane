/**
 * The window's side of the browsers that look at the whole app: hears what their pages ask, by the bridge in Rust, and tells
 * them the documents (`./docs`), does the acts they ask for (`./acts`) and makes their changes (`./edits`). Does nothing while no page is there.
 */
import { appBridgeSay, onAppBridgeTold, webAccessState } from "@/ipc/webAccess";
import type { Asked } from "@/follower/actWire";
import { browserChanged } from "./changed";
import { runAct } from "./acts/all";
import { actMessages } from "./acts/messages";
import { createActs } from "./acts/run";
import { tellDone } from "./acts/tell";
import { createLeader } from "./docs";
import { runEdit } from "./edits/all";
import { editMessages } from "./edits/messages";
import { createEdits } from "./edits/run";
import type { Edit } from "@/follower/editWire";

/** By the list as it stands. One that cannot be read says no: what waited is asked again, where a yes could not be taken back. */
export const isPaired = (browserId: string): Promise<boolean> =>
  webAccessState().then(
    ({ devices }) => devices.some(({ id, rights }) => id === browserId && rights.includes("app")),
    (error: unknown) => {
      console.warn("the paired browsers could not be read", error);
      return false;
    },
  );

export async function installLeader(): Promise<() => void> {
  // In the order they were said: each goes once the one before it was taken by Rust.
  let last: Promise<unknown> = Promise.resolve();
  const say = (page: number, body: unknown) => {
    last = last.then(() => appBridgeSay({ page, body })).catch((error: unknown) => console.warn("a browser was not told", error));
  };
  const epoch = crypto.randomUUID();
  const leader = createLeader({ say, epoch });
  const acts = createActs({
    say,
    epoch,
    run: runAct,
    isPaired,
    dropped: (browser, act) => act !== "became" && tellDone(browser, { workspaceId: "", what: actMessages.asked[act], did: actMessages.told.dropped }),
  });
  const edits = createEdits({
    say,
    epoch,
    leader,
    run: runEdit,
    isPaired,
    dropped: (browser) => tellDone(browser, { workspaceId: "", what: editMessages.asked, did: actMessages.told.dropped }),
  });
  const unlisten = await onAppBridgeTold((told) => {
    if (told.kind === "changed") browserChanged(told.browser, told.change);
    else if (told.kind === "left") {
      leader.left(told.page);
      acts.left(told.page);
      edits.left(told.page);
    }
    // Rust read it into the acts there are, each with its fields.
    else if (told.kind === "act") void acts.heard(told.page, told.browser, told.id, { act: told.act, args: told.args } as Asked);
    else if (told.kind === "edit") void edits.heard(told.page, told.browser, told.id, { edit: told.edit, args: told.args } as Edit);
    else if (told.kind === "doc") void leader.heard(told.page, told.body).catch((error: unknown) => console.warn("a browser's question was not answered", error));
  });
  const deaf = leader.listen();
  return () => {
    unlisten();
    deaf();
  };
}

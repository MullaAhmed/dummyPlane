/**
 * What runs the interface in a browser of the person's: the reads the PC allows (`./reads`), over the page's one connection,
 * and its events. Everything that would act is refused here, before anything is sent.
 */
import { plainHost } from "@/host/plain";
import type { Host, InvokeArgs, UnlistenFn } from "@/host/types";
import { APP_EVENTS } from "@/host/wire";
import type { Link } from "./link";
import { READS, SETTING_KEYS } from "./reads";

const refused = (what: string) => Promise.reject({ kind: "refused", message: `${what} is done on the PC: a browser only looks` });

export function followerHost(link: Pick<Link, "call" | "onEvent">): Host {
  const answer = (command: string, args?: InvokeArgs): Promise<unknown> => {
    // Only a named record of arguments travels: a command that takes raw bytes writes.
    if (!READS.has(command) || args instanceof ArrayBuffer || ArrayBuffer.isView(args) || Array.isArray(args)) {
      console.warn(`"${command}" was not asked of the PC: a browser only looks`);
      return refused(`"${command}"`);
    }
    const named = (args ?? {}) as Record<string, unknown>;
    if (command === "get_setting" && !SETTING_KEYS.has(String(named.key))) return refused(`the setting "${String(named.key)}"`);
    return link.call(command, named);
  };
  let id = 0;
  return {
    ...plainHost(answer),
    listen: (event, handler): Promise<UnlistenFn> => {
      if (!(APP_EVENTS as readonly string[]).includes(event)) return Promise.resolve(() => undefined);
      return Promise.resolve(link.onEvent(event, (payload) => handler({ event, id: ++id, payload: payload as never })));
    },
  };
}

/**
 * `@/host` in the Chat view's page, which has no way to Rust: one read, asked of the app over the bridge, and a link, which the
 * app opens once it has checked it again. What else of the door a part drawn there names is added here, or the build fails.
 */
import type { Host } from "@/host/types";
import { openIn, readImage } from "../doors";

export type { InvokeArgs, InvokeOptions } from "@/host/types";

export const invoke = ((command: string, args?: Record<string, unknown>): Promise<unknown> => {
  if (command === "read_output_image" && typeof args?.path === "string") return readImage(args.path);
  return Promise.reject({ kind: "io", message: `${command} is not for this page` });
}) as Host["invoke"];
export const openUrl: Host["openUrl"] = async (url) => void openIn(String(url));
/** Named by modules an output shares with the app, and never called here. */
export const listen: Host["listen"] = () => Promise.resolve(() => undefined);
export const createChannel: Host["createChannel"] = () => ({ onmessage: () => undefined });

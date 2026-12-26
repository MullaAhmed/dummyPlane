/** `@tauri-apps/api/core` in the Chat view's page, which has no way to Rust: one read, asked of the app over the bridge. */
import { readImage } from "../doors";

export type InvokeArgs = Record<string, unknown>;
export type InvokeOptions = Record<string, unknown>;

export function invoke(command: string, args?: InvokeArgs): Promise<unknown> {
  if (command === "read_output_image" && typeof args?.path === "string") return readImage(args.path);
  return Promise.reject({ kind: "io", message: `${command} is not for this page` });
}
export const isTauri = () => false;
export const convertFileSrc = () => "";
export class Channel {}

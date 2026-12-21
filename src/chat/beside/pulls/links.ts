import { openUrl } from "@tauri-apps/plugin-opener";
import { isWebLink } from "@/nodes/terminal/links";

/** Every word of a pull request and its checks is other people's: only a web address opens, through the app's opener. */
export function openWeb(url: string): void {
  if (isWebLink(url)) void openUrl(url).catch((error: unknown) => console.warn("link not opened", error));
}

/** The name to say for where a link leads, or null for one that must not be drawn. */
export function hostName(url: string, github: string): string | null {
  if (!isWebLink(url)) return null;
  const { host } = new URL(url);
  return host === "github.com" ? github : host;
}

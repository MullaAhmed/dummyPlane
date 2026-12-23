import { heldFile } from "@/engine/chatFiles";
import { engineLink } from "@/engine/link";
import type { SentFile } from "@/engine/sentMessages";

/**
 * A picture a message went with, as a URL the page may show (`blob:`: the app's CSP lets no image in from the engine's
 * port). Just sent, from the file this run still holds; else, a reopened chat's or one sent before a restart, fetched
 * from the engine (`assets.createUrl`, an attachment shown inline, as T3's own client asks for it). One fetch per picture.
 */
const urls = new Map<string, Promise<string>>();

async function fetched(file: SentFile): Promise<string> {
  const held = heldFile(file.id);
  if (held) return URL.createObjectURL(held);
  const connection = engineLink.connection;
  if (!connection?.url) throw new Error("no engine");
  const { relativeUrl } = await connection.call<{ relativeUrl: string }>("assets.createUrl", {
    resource: { _tag: "attachment", attachmentId: file.id, fileName: file.name, ...(file.mimeType ? { mimeType: file.mimeType } : {}), disposition: "inline" },
  });
  const answer = await fetch(connection.url + relativeUrl);
  if (!answer.ok) throw new Error(`picture ${answer.status}`);
  const blob = await answer.blob();
  // Only a picture is drawn: anything else the engine answered is not.
  if (!blob.type.startsWith("image/")) throw new Error("not a picture");
  return URL.createObjectURL(blob);
}

export function sentImageUrl(file: SentFile): Promise<string> {
  let url = urls.get(file.id);
  if (!url) {
    url = fetched(file);
    urls.set(file.id, url);
    // A failed fetch is tried again at the next showing.
    url.catch(() => urls.delete(file.id));
  }
  return url;
}

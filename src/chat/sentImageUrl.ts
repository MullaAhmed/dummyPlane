import { fileSent, heldFile } from "@/engine/chatFiles";
import { engineLink } from "@/engine/link";
import type { SentFile } from "@/engine/sentMessages";

type Named = Pick<SentFile, "id" | "name"> & Partial<Pick<SentFile, "mimeType">>;

/**
 * A picture of a message, as a URL the page may show (`blob:`: the app's CSP lets no image in from the engine's port).
 * Being written or just sent, from the file this run still holds; else, a reopened chat's or one from before a restart,
 * fetched from the engine (`assets.createUrl`, an attachment shown inline, as T3's own client asks for it). One fetch per
 * picture.
 */
const urls = new Map<string, Promise<string>>();
/** By the file itself: it is known by one id while it is written and by the engine's once sent, and stays one picture. */
const held = new WeakMap<File, string>();

/** The URL of a picture this run holds the file of: there at once, so nothing blinks when the message is sent. */
export function knownImageUrl(id: string): string | undefined {
  const file = heldFile(id);
  if (!file) return undefined;
  let url = held.get(file);
  if (!url) held.set(file, (url = URL.createObjectURL(file)));
  return url;
}

/** The picture is taken off its message: its URL no longer keeps its bytes. Before the file itself is let go. */
export function forgetImageUrl(id: string) {
  const file = heldFile(id);
  const url = file && held.get(file);
  if (!url) return;
  held.delete(file);
  URL.revokeObjectURL(url);
}

async function fetched({ id, name, mimeType = fileSent(id)?.mimeType }: Named): Promise<string> {
  const connection = engineLink.connection;
  if (!connection?.url) throw new Error("no engine");
  const { relativeUrl } = await connection.call<{ relativeUrl: string }>("assets.createUrl", {
    resource: { _tag: "attachment", attachmentId: id, fileName: name, ...(mimeType ? { mimeType } : {}), disposition: "inline" },
  });
  const answer = await fetch(connection.url + relativeUrl);
  if (!answer.ok) throw new Error(`picture ${answer.status}`);
  const blob = await answer.blob();
  // Only a picture is drawn: anything else the engine answered is not.
  if (!blob.type.startsWith("image/")) throw new Error("not a picture");
  return URL.createObjectURL(blob);
}

export function sentImageUrl(file: Named): Promise<string> {
  const known = knownImageUrl(file.id);
  if (known) return Promise.resolve(known);
  let url = urls.get(file.id);
  if (!url) {
    url = fetched(file);
    urls.set(file.id, url);
    // A failed fetch is tried again at the next showing.
    url.catch(() => urls.delete(file.id));
  }
  return url;
}

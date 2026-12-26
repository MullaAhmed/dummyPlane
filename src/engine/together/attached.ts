/**
 * The files of a message read back from a saved session. The engine hands an agent each file as a line after the words
 * (`[Attached image "a.png" is saved at: ...]`, t3 0.1.16 attachmentPrompt.ts), the CLI keeps that text, and an import
 * gives it back with no files: the path would be shown as if the person had written it.
 *
 * Only an imported message is read so (`../reducer.ts`; for the chat page, `@/chat/client/bridge` answers it), and only lines at its very end, in the engine's exact words, that
 * name a file of the engine's own attachments folder by its own naming. The path itself is never opened: the picture is
 * asked of the engine by its id, which it looks up in that folder alone.
 * - `files`: this app sent those words with files of those names (`./handed.ts`), so the lines are the engine's.
 * - `named`: nothing says who wrote the lines (sent before the app kept a mark, or from elsewhere). Nothing is fetched:
 *   the name stands as a quiet chip, and the line itself is a press away, as it may be the person's own words.
 */
import type { SentFile } from "../sentMessages";
import { sentWithFiles } from "./handed";

/** A file a message says it went with, and the line that says so, word for word. */
export interface NamedFile {
  name: string;
  line: string;
}

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/**
 * An id as the engine makes it (t3 0.1.16 attachmentStore.ts, ATTACHMENT_ID_PATTERN): its thread's own, made safe (an
 * imported thread's is "import-claudeagent-..."), a UUID, and for a file that is no picture its extension ("...-md.md").
 */
const ID = `[a-z0-9_]+(?:-[a-z0-9_]+)*-${UUID}(?:-[a-z0-9]{1,10})?`;
const LINE = new RegExp(`(?:^|\\n\\n)(\\[Attached (image|file) "([^\\n]{1,255}?)" is saved at: [^\\n]*[\\\\/]userdata[\\\\/]attachments[\\\\/](${ID})\\.[a-z0-9]{1,10}(?: \\(text extracted to: [^\\n]*\\))?\\])$`, "i");

export function readAttached(whole: string): { text: string; files?: SentFile[]; named?: NamedFile[] } {
  const files: SentFile[] = [];
  const named: NamedFile[] = [];
  let text = whole.replace(/\r\n?/g, "\n").trimEnd();
  for (let found = LINE.exec(text); found; found = LINE.exec(text)) {
    const [, line, type, name, id] = found;
    files.unshift({ type: type!.toLowerCase() === "image" ? "image" : "file", id: id!, name: name!, mimeType: "", sizeBytes: 0 });
    named.unshift({ name: name!, line: line! });
    text = text.slice(0, found.index);
  }
  if (files.length === 0) return { text: whole };
  return sentWithFiles(text, files.map((file) => file.name)) ? { text, files } : { text, named };
}

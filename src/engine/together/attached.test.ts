// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { applyItem, emptyChat, type ChatMessage, type ChatState } from "../reducer";
import { readAttached } from "./attached";
import { markSentFiles, resetHandedForTests } from "./handed";

const ID = "05bb332d-89c6-4352-9caf-9b650fd89e8d-cac15924-82cc-45cf-8102-25703cb51b96";
const OTHER = "05bb332d-89c6-4352-9caf-9b650fd89e8d-d768c76d-a3f9-4137-b009-b9d0a3e8ac1e";
const line = (name: string, id = ID, folder = "C:\\Users\\me\\engine\\home\\userdata\\attachments\\") => `[Attached image "${name}" is saved at: ${folder}${id}.png]`;
const WORDS = "Old is [Image 1], new is [Image 2]";
const WHOLE = `${WORDS}\n\n${line("red.png")}\n\n${line("green.png", OTHER)}`;
const read = (text: string, creationSource: string): ChatMessage =>
  applyItem(emptyChat as ChatState, { kind: "event", sequence: 1, event: { type: "message.updated", payload: { id: "m", role: "user", text, creationSource, createdBy: "user", attachments: [] } } }).entries[0] as ChatMessage;

beforeEach(() => {
  localStorage.clear();
  resetHandedForTests();
});

describe("the files of a message read back from a saved session", () => {
  it("are its pictures again, in order, when this app sent those words with them", () => {
    markSentFiles(WORDS, ["red.png", "green.png"]);
    const message = read(WHOLE, "server");
    expect(message.text).toBe(WORDS);
    expect(message.files?.map((file) => [file.type, file.id, file.name])).toEqual([["image", ID, "red.png"], ["image", OTHER, "green.png"]]);
    expect(message.named).toBeUndefined();
  });

  it("are only names when nothing says who wrote the lines, each line kept word for word", () => {
    const message = read(WHOLE, "server");
    expect(message.text).toBe(WORDS);
    expect(message.files).toBeUndefined();
    expect(message.named).toEqual([{ name: "red.png", line: line("red.png") }, { name: "green.png", line: line("green.png", OTHER) }]);
  });

  it("stay the person's own words in a message they wrote in a chat, even the very same", () => {
    markSentFiles(WORDS, ["red.png", "green.png"]);
    const message = read(WHOLE, "web");
    expect(message.text).toBe(WHOLE);
    expect(message.files).toBeUndefined();
    expect(message.named).toBeUndefined();
  });

  it("are not read from another folder, another naming, or the middle of the words", () => {
    for (const text of [
      `Look\n\n${line("a.png", ID, "C:\\Users\\me\\Pictures\\")}`,
      `Look\n\n${line("a.png", "secret")}`,
      `Look\n\n${line("a.png", `..\\..\\${ID}`)}`,
      `${line("a.png")}\n\nis what it wrote`,
      `Look ${line("a.png")}`,
    ])
      expect(readAttached(text)).toEqual({ text });
  });

  it("are read by every id the engine makes: a file's with its extension, an imported chat's own", () => {
    const file = `[Attached file "notes.md" is saved at: C:\\Users\\me\\engine\\home\\userdata\\attachments\\${ID}-md.md]`;
    const again = `import-claudeagent-${ID}`;
    markSentFiles("Read", ["notes.md", "a.png"]);
    expect(readAttached(`Read\n\n${file}\n\n${line("a.png", again)}`)).toMatchObject({ text: "Read", files: [{ type: "file", id: `${ID}-md` }, { type: "image", id: again }] });
  });

  it("are read when there were no words", () => {
    markSentFiles("", ["red.png"]);
    expect(readAttached(line("red.png"))).toMatchObject({ text: "", files: [{ id: ID }] });
  });
});

import { describe, expect, it } from "vitest";
import { annotationOf, fromEngine, toEngine, type Picked } from "./picked";
import { linkedByNumber, sentByNumber, shownByNumber, type NumberedMessage } from "./pictureNumbers";

/** Pictures as they are pasted: all of one name. */
const pictures = (...ids: string[]) => ids.map((id) => ({ type: "image" as const, id, name: "image.png", mimeType: "image/png", sizeBytes: 12 }));
const notes = { type: "file" as const, id: "notes", name: "notes.md", mimeType: "text/markdown", sizeBytes: 3 };
const link = (id: string, label = "image.png") => `![${label}](t3-context://v1/image/image_${id})`;
const record = (id: string, attachmentId = id) => ({ version: 1, kind: "image", contextId: `image_${id}`, label: "image.png", attachmentId, name: "image.png", mimeType: "image/png", sizeBytes: 12 });
/** As the page has a message of its field: a link and a record for each picture. */
const written = (text: string, ...ids: string[]) => ({ text, attachments: pictures(...ids), context: { version: 1 as const, records: ids.map((id) => record(id)) } });
const pick: Picked = { id: "p1", label: "button “Save” · Shop", pageUrl: "https://shop.test/", pageTitle: "Shop", tag: "button", selector: "#save", html: "<button>", looks: "size: 1 × 1 px", component: null, file: null, line: null };

describe("what the page sends", () => {
  it("says each picture by its number, in the words the card sends", () => {
    const text = `Make ${link("a")} look like ${link("b")} please`;
    const sent = sentByNumber(written(text, "a", "b"));
    expect(sent).toEqual({ text: "Make [Image 1] look like [Image 2] please" });
    expect(sent).toEqual({ text: toEngine("Make [Image 1] look like [Image 2] please", pictures("a", "b")).text });
  });

  it("counts the pictures there are: the first of three taken off, the second is Image 1", () => {
    expect(sentByNumber(written(`${link("b")} then ${link("c")}`, "b", "c")).text).toBe("[Image 1] then [Image 2]");
  });

  it("counts pictures alone, whatever file goes between them", () => {
    const { context } = written("", "a", "b");
    expect(sentByNumber({ text: link("b"), context, attachments: [...pictures("a"), notes, ...pictures("b")] }).text).toBe("[Image 2]");
  });

  it("finds a picture by the id the engine gave it", () => {
    expect(sentByNumber({ text: link("a"), attachments: pictures("up-1"), context: { version: 1, records: [record("a", "up-1")] } }).text).toBe("[Image 1]");
  });

  it("keeps what else the words point at, and a link whose picture does not go with them", () => {
    const thread = { kind: "thread", contextId: "thread_1", label: "Plan" };
    const text = `[Plan](t3-context://v1/thread/thread_1) ${link("a")} ${link("gone")}`;
    expect(sentByNumber({ text, attachments: pictures("a"), context: { version: 1, records: [thread, record("a"), record("gone")] } })).toEqual({
      text: `[Plan](t3-context://v1/thread/thread_1) [Image 1] ${link("gone")}`,
      context: { version: 1, records: [thread, record("gone")] },
    });
  });

  it("keeps the record of what was picked in the browser, with its picture's, as the card sends them", () => {
    const [plain, picked] = [pictures("a")[0]!, { ...pictures("p1")[0]!, pick }];
    const card = toEngine("[Image 1] and [Image 2]", [plain, picked]);
    const page = sentByNumber({ text: card.text.replace("[Image 1]", link("a")), attachments: card.attachments, context: { version: 1, records: [record("a"), ...(card.context!.records as never[])] } });
    expect(page).toEqual({ text: card.text, context: card.context });
    // As the page's field has one, for the same number.
    expect(annotationOf(pick).id).toBe("p1");
  });
});

describe("a sent message as the page shows it", () => {
  it("has the page's link for each number, sent from the card", () => {
    const message = { text: "Make [Image 2] look like [Image 1]", attachments: pictures("a", "b") };
    const shown = shownByNumber(message);
    expect(shown.text).toBe(`Make ${link("b", "Image 2")} look like ${link("a", "Image 1")}`);
    expect(shown.context?.records).toMatchObject([
      { contextId: "image_b", kind: "image", label: "Image 2", attachmentId: "b", name: "image.png" },
      { contextId: "image_a", kind: "image", label: "Image 1", attachmentId: "a" },
    ]);
  });

  it("names by number those a message of before had by their files' names", () => {
    const shown = shownByNumber(written(`${link("a")} and ${link("b")}`, "a", "b"));
    expect(shown.text).toBe(`${link("a", "Image 1")} and ${link("b", "Image 2")}`);
    expect(shown.context?.records.map((one) => (one as { label?: string }).label)).toEqual(["Image 1", "Image 2"]);
  });

  it("goes back to the words that were sent, and is the same shown twice", () => {
    const message: NumberedMessage = { text: "See [Image 1], then [Image 2] ", attachments: pictures("a", "b") };
    const shown = { ...message, ...shownByNumber(message) };
    expect(sentByNumber(shown)).toEqual({ text: message.text });
    expect(shownByNumber(shown)).toEqual({ text: shown.text, context: shown.context });
    expect(fromEngine(shown.text, shown.context, message.attachments as never).text).toBe(message.text);
  });

  it("leaves a number with no picture behind it, code, and a link of the person's own", () => {
    const text = "[Image 3] `[Image 1]` [Image 1](https://a.test) [Image 1](the red one)\n```\n[Image 1]\n```\n[Image 1]";
    expect(shownByNumber({ text, attachments: pictures("a") }).text).toBe(`[Image 3] \`[Image 1]\` [Image 1](https://a.test) ${link("a", "Image 1")}(the red one)\n\`\`\`\n[Image 1]\n\`\`\`\n${link("a", "Image 1")}`);
    expect(shownByNumber({ text: "```\n[Image 1]", attachments: pictures("a") })).toEqual({ text: "```\n[Image 1]" });
  });

  it("adds nothing to a message without pictures, or whose words name none", () => {
    expect(shownByNumber({ text: "[Image 1]" })).toEqual({ text: "[Image 1]" });
    expect(shownByNumber({ text: "Look", attachments: pictures("a") })).toEqual({ text: "Look" });
  });
});

it("gives words copied out of a message their pictures back", () => {
  const shown = shownByNumber({ text: "Make [Image 2] red", attachments: pictures("a", "b") });
  expect(linkedByNumber("Make [Image 2] red, not [Image 1]", shown.context!.records)).toBe(`Make ${link("b", "Image 2")} red, not [Image 1]`);
});

/** The changes there are, the same in Rust's closed list, on the wire and in the window: one missing from any would never be made, or never be checked. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { ELEMENTS_MOST, PIECE_POINTS, PIECES_MOST, SHAPES } from "@/follower/editWire";

const read = (path: string) => readFileSync(resolve(__dirname, "../../..", path), "utf8").replace(/\r\n/g, "\n");
const between = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));
const small = (name: string) => name[0].toLowerCase() + name.slice(1);

it("are the same for Rust, for the wire and for the window, and none deletes a node but a quick note", () => {
  const rust = read("src-tauri/src/chat_client/app_bridge/edits.rs");
  const listed = [...between(rust, "pub enum Edit {", "\n}").matchAll(/^ {4}([A-Z]\w*) \{/gm)].map(([, name]) => small(name)).sort();
  const wire = [...between(read("src/follower/editWire.ts"), "export interface EditArgs {", "\n}").matchAll(/^ {2}(\w+): /gm)].map(([, name]) => name).sort();
  const done = [...read("src/leader/edits/all.ts").matchAll(/case "(\w+)"/g)].map(([, name]) => name);
  expect(listed).toEqual(wire);
  // `points` are kept until the drawing they are of.
  expect(listed).toEqual(["points", ...done].sort());
  expect(listed).toEqual(
    ["cardAdd", "cardEdit", "cardGone", "cardIssue", "cardMove", "columnAdd", "columnGone", "columnMove", "columnName", "draw", "erase", "group", "nameGroup", "note", "noteGone", "noteText", "place", "points", "undo", "ungroup"].sort(),
  );
  const shapes = [...between(rust, "pub enum Shape {", "\n}").matchAll(/^ {4}(\w+),/gm)].map(([, name]) => small(name));
  expect(shapes).toEqual([...SHAPES]);
  const number = (name: string) => Number(new RegExp(`const ${name}: \\w+ = ([\\d_]+);`).exec(rust)?.[1].replaceAll("_", ""));
  expect([number("PIECE_POINTS"), number("PIECES_MOST"), number("ELEMENTS_MOST")]).toEqual([PIECE_POINTS, PIECES_MOST, ELEMENTS_MOST]);
});

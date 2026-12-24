import { beforeEach, expect, it, vi } from "vitest";
import { getSetting, setSetting } from "@/ipc/db";
import { copiesOnSelect, copyMessage, loadSelectCopy, selectCopyStore, setSelectCopy } from "./selectCopySetting";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn(() => Promise.resolve()) }));

beforeEach(() => selectCopyStore.setState({ enabled: true }));

it("is on by default, and when the setting cannot be read", async () => {
  vi.mocked(getSetting).mockResolvedValueOnce(null);
  await loadSelectCopy();
  expect(copiesOnSelect()).toBe(true);
  vi.mocked(getSetting).mockRejectedValueOnce(new Error("no database"));
  await loadSelectCopy();
  expect(copiesOnSelect()).toBe(true);
});

it("is off once turned off, saved, and read so again", async () => {
  await setSelectCopy(false);
  expect(setSetting).toHaveBeenCalledWith("ui.copyOnSelect", false);
  selectCopyStore.setState({ enabled: true });
  vi.mocked(getSetting).mockResolvedValueOnce(false);
  await loadSelectCopy();
  expect(copiesOnSelect()).toBe(false);
});

it("holds for the Chat view's client too: the page is told the switch and the word", async () => {
  expect(copyMessage()).toEqual({ dp: "copySelect", on: true, word: "Copied" });
  await setSelectCopy(false);
  expect(copyMessage().on).toBe(false);
});

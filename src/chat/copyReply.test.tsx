// @vitest-environment happy-dom
/** A reply on a card and each block of its code can be copied, as they were written. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { toastError } from "@/lib/errorToast";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

const written = vi.hoisted(() => vi.fn((_text: string) => Promise.resolve()));
vi.mock("@/app/selectCopySetting", async (real) => ({ ...(await real<object>()), writeClipboard: written }));
vi.mock("@/lib/errorToast", () => ({ toastError: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEXT = "Run **this**:\n\n```sh\nnpm test -- --run\n  # twice\n```";
let root: Root;
let host: HTMLDivElement;
const draw = (streaming: boolean) => {
  const rows: FeedRow[] = [{ kind: "message", id: "m", entry: { kind: "message", id: "m", role: "assistant", text: TEXT, streaming, run: 1, at: 1 } }];
  return act(async () => root.render(<ChatBody shown={shownOf({ rows })} actions={actionsOf()} />));
};
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

beforeEach(() => {
  written.mockReset().mockResolvedValue(undefined);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("copies a block's code alone, and a reply whole with its Markdown", async () => {
  await draw(false);
  await act(async () => button("Copy code")!.click());
  expect(written).toHaveBeenLastCalledWith("npm test -- --run\n  # twice");
  expect(button("Copied")).not.toBeNull();
  await act(async () => button("Copy reply")!.click());
  expect(written).toHaveBeenLastCalledWith(TEXT);
});

it("offers no half reply while it is being written", async () => {
  await draw(true);
  expect(button("Copy reply")).toBeNull();
});

it("says so when nothing could be copied", async () => {
  written.mockRejectedValue(new Error("denied"));
  await draw(false);
  await act(async () => button("Copy code")!.click());
  expect(toastError).toHaveBeenCalledOnce();
  expect(button("Copied")).toBeNull();
});

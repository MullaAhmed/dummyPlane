// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectClient } from "./bridge";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

const PAGE = "http://dp-0123456789abcdef.localhost:5555/env/thread";
const ORIGIN = new URL(PAGE).origin;

/** A frame whose window records what the app posts to it. */
function frame() {
  const posted: { message: unknown; origin: string }[] = [];
  const contentWindow = { postMessage: (message: unknown, origin: string) => posted.push({ message, origin }) };
  return { iframe: { contentWindow } as unknown as HTMLIFrameElement, posted };
}

const from = (source: unknown, origin: string, data: unknown) => window.dispatchEvent(new MessageEvent("message", { source: source as Window, origin, data }));

describe("the app's side of the handshake (N5)", () => {
  let off = () => {};
  afterEach(() => off());

  it("answers the page's hello to the proxy's origin alone, and nothing else", () => {
    const { iframe, posted } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, hello: true });
    expect(posted).toEqual([{ message: { dp: "hello" }, origin: ORIGIN }]);
  });

  it("answers no hello from another origin or another window", () => {
    const { iframe, posted } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, "http://evil.localhost", { dpClient: true, hello: true });
    from({ postMessage: vi.fn() }, ORIGIN, { dpClient: true, hello: true });
    expect(posted).toEqual([]);
  });
});

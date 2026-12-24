// The locks an agent's tab gets before its first page (src-tauri/src/browser/agent-locks.js), run in a window of its
// own (node's vm), as a page with passkeys, payment and print would have it.
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import AGENT_LOCKS from "../../src-tauri/src/browser/agent-locks.js?raw";

interface FakeWindow {
  [key: string]: unknown;
  navigator: { credentials: { get(o?: unknown): Promise<unknown>; create(o?: unknown): Promise<unknown> } };
  calls: string[];
}

/** A page's window, unlocked: what reaches it is written down in `calls`. */
function windowLike(): FakeWindow {
  const context = vm.createContext({ DOMException, console });
  vm.runInContext(
    `var window = globalThis; var calls = [];
     function Navigator() {}
     Object.defineProperty(Navigator.prototype, "credentials", { get() { return { get: async () => calls.push("get"), create: async () => calls.push("create") }; }, configurable: true });
     var navigator = new Navigator();
     function PublicKeyCredential() {} function CredentialsContainer() {} function PaymentRequest() {}
     function print() { calls.push("print"); }
     function HTMLIFrameElement() {}
     Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { get() { return this.child; }, configurable: true, enumerable: true });
     Object.defineProperty(HTMLIFrameElement.prototype, "contentDocument", { get() { return { defaultView: this.child }; }, configurable: true, enumerable: true });`,
    context,
  );
  return context as unknown as FakeWindow;
}

const run = (w: FakeWindow, code: string): unknown => vm.runInContext(code, w as unknown as vm.Context);

function locked(): FakeWindow {
  const w = windowLike();
  run(w, AGENT_LOCKS);
  return w;
}

describe("an agent's tab is locked before its page runs", () => {
  it("refuses every passkey request: nothing reaches Windows Hello", async () => {
    const w = locked();
    await expect(w.navigator.credentials.get({ publicKey: {} })).rejects.toMatchObject({ name: "NotAllowedError" });
    await expect(w.navigator.credentials.create({ publicKey: {} })).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(w.PublicKeyCredential).toBeUndefined();
    expect(w.CredentialsContainer).toBeUndefined();
    expect(w.calls).toEqual([]);
  });

  it("cannot be undone by the page", async () => {
    const w = locked();
    expect(() => run(w, `Object.defineProperty(navigator, "credentials", { value: { get: async () => "mine" } })`)).toThrow();
    run(w, `PublicKeyCredential = function again() {}; Navigator.prototype.credentials = null;`);
    expect(w.PublicKeyCredential).toBeUndefined();
    await expect(w.navigator.credentials.get({})).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(w.calls).toEqual([]);
  });

  it("opens no print dialog and no payment sheet", () => {
    const w = locked();
    run(w, `print(); try { print = function () { calls.push("mine") } } catch (e) {} print();`);
    expect(w.calls).toEqual([]);
    expect(w.PaymentRequest).toBeUndefined();
  });

  it("locks a frame's own window as soon as the page reaches it", async () => {
    const w = locked();
    const child = windowLike();
    const frame = run(w, `var f = new HTMLIFrameElement(); f`) as { child: unknown };
    frame.child = child;
    expect(run(w, `f.contentWindow`)).toBe(child);
    expect(child.PublicKeyCredential).toBeUndefined();
    await expect(child.navigator.credentials.get({})).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(child.calls).toEqual([]);
  });

  it("leaves an unlocked window as it was (the test's own page works)", async () => {
    const w = windowLike();
    await w.navigator.credentials.get({});
    expect(w.calls).toEqual(["get"]);
  });
});

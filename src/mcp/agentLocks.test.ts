// The locks an agent's tab gets before its first page (src-tauri/src/browser/agent-locks.js), run in windows of their
// own (node's vm), as a page with passkeys, payment, print and frames would have them.
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import AGENT_LOCKS from "../../src-tauri/src/browser/agent-locks.js?raw";

interface FakeWindow {
  [key: string]: unknown;
  navigator: { credentials: { get(o?: unknown): Promise<unknown>; create(o?: unknown): Promise<unknown> } };
  calls: string[];
}

/**
 * A page's window, unlocked: what reaches the real passkey API or print is written down in `calls`. Its document's
 * `appendChild` puts a child window at `window[n]` (as an iframe does), and `open` returns a new window.
 */
function windowLike(): FakeWindow {
  const context = vm.createContext({ DOMException, console });
  vm.runInContext(
    `var window = globalThis; var calls = []; var length = 0;
     function CredentialsContainer() {}
     CredentialsContainer.prototype.get = async function () { calls.push("get"); };
     CredentialsContainer.prototype.create = async function () { calls.push("create"); };
     var real = new CredentialsContainer();
     function Navigator() {}
     Object.defineProperty(Navigator.prototype, "credentials", { get() { return real; }, configurable: true });
     var navigator = new Navigator();
     function PublicKeyCredential() {} function PaymentRequest() {}
     function print() { calls.push("print"); }
     function Node() {}
     var document = new Node(); document.defaultView = window;
     Node.prototype.appendChild = function (c) { if (c && c.child) { window[length] = c.child; length++; } return c; };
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

/** An iframe element of `w` whose window is a fresh, unlocked realm. */
function frameOf(w: FakeWindow): { frame: unknown; child: FakeWindow } {
  const child = windowLike();
  const frame = run(w, `new HTMLIFrameElement()`) as { child: unknown };
  frame.child = child;
  return { frame, child };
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

  it("refuses through a container the page held before the lock (a person's tab locked late)", async () => {
    const w = windowLike();
    run(w, `var saved = navigator.credentials;`);
    run(w, AGENT_LOCKS);
    await expect(run(w, `saved.get({})`) as Promise<unknown>).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(w.calls).toEqual([]);
  });

  it("opens no print dialog and no payment sheet", () => {
    const w = locked();
    run(w, `print(); try { print = function () { calls.push("mine") } } catch (e) {} print();`);
    expect(w.calls).toEqual([]);
    expect(w.PaymentRequest).toBeUndefined();
  });

  it("locks a frame's own window as soon as the page reaches it by contentWindow", async () => {
    const w = locked();
    const { frame, child } = frameOf(w);
    (w as Record<string, unknown>).f = frame;
    expect(run(w, `f.contentWindow`)).toBe(child);
    expect(child.PublicKeyCredential).toBeUndefined();
    await expect(child.navigator.credentials.get({})).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(child.calls).toEqual([]);
  });

  it("locks a frame reached by window[n] or frames[n] at once after its insertion, print included", async () => {
    const w = locked();
    const { frame, child } = frameOf(w);
    (w as Record<string, unknown>).f = frame;
    run(w, `document.appendChild(f)`);
    // Reached by index, never through contentWindow.
    const reached = run(w, `window[0]`) as FakeWindow;
    expect(reached).toBe(child);
    await expect(run(w, `window[0].navigator.credentials.get({})`) as Promise<unknown>).rejects.toMatchObject({ name: "NotAllowedError" });
    run(w, `window[0].print()`);
    expect(child.calls).toEqual([]);
  });

  it("asks another site's window once, not after each insertion, and locks it when it is the page's site again", () => {
    const w = locked();
    // As the browser shows one: its tag reads as undefined, all else of its own throws.
    const child = windowLike();
    let foreign = true;
    let threw = 0;
    const other = new Proxy(child, {
      get(target, key) {
        if (key === Symbol.toStringTag) return foreign ? undefined : "Window";
        if (foreign) {
          threw += 1;
          throw new DOMException("another site", "SecurityError");
        }
        return Reflect.get(target, key) as unknown;
      },
    });
    const frame = run(w, `new HTMLIFrameElement()`) as { child: unknown };
    frame.child = other;
    (w as unknown as { put: unknown }).put = frame;
    run(w, "document.appendChild(put)");
    expect(threw).toBe(1);
    run(w, "for (let i = 0; i < 100; i++) document.appendChild({})");
    expect(threw).toBe(1);
    foreign = false;
    run(w, "document.appendChild({})");
    expect(child.__dpLocked).toBe(true);
  });

  it("gives the main window no real container through another realm's getter", async () => {
    const w = locked();
    const { frame } = frameOf(w);
    (w as Record<string, unknown>).f = frame;
    run(w, `document.appendChild(f)`);
    const borrowed = run(w, `Object.getOwnPropertyDescriptor(window[0].Navigator.prototype, "credentials").get.call(navigator)`) as FakeWindow["navigator"]["credentials"];
    await expect(borrowed.get({})).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(w.calls).toEqual([]);
  });

  it("locks the window that window.open hands back (through __dpLock)", async () => {
    const w = locked();
    const popup = windowLike();
    (run(w, `__dpLock`) as (x: unknown) => void)(popup);
    await expect(popup.navigator.credentials.get({})).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(() => run(w, `__dpLock = function () {}`)).not.toThrow();
    expect(typeof run(w, `__dpLock`)).toBe("function");
    expect(run(w, `__dpLock.toString()`)).not.toBe("function () {}");
  });

  it("leaves an unlocked window as it was (the test's own page works)", async () => {
    const w = windowLike();
    await w.navigator.credentials.get({});
    expect(w.calls).toEqual(["get"]);
  });
});

import { expect, it, vi } from "vitest";

vi.mock("./homeThreadDialog", () => ({ openHomeThread: vi.fn() }));

import { homeThreadOf } from "./homeThread";

const SESSION = "11111111-2222-4333-8444-555555555555";

it("shows a projection's title, latest messages, whether it runs and the conversation it is on", () => {
  const shown = homeThreadOf({
    thread: { title: "Fix the login" },
    runs: [{ status: "completed" }],
    messages: [
      { role: "user", text: "Fix the login page" },
      { role: "assistant", text: "Done." },
      { role: "assistant", text: "   " },
    ],
    providerThreads: [{ nativeThreadRef: null }, { nativeThreadRef: { nativeId: SESSION } }],
  });
  expect(shown).toEqual({ title: "Fix the login", running: false, sessionId: SESSION, messages: [{ role: "user", text: "Fix the login page" }, { role: "assistant", text: "Done." }] });
  expect(homeThreadOf({ runs: [{ status: "running" }] }).running).toBe(true);
});

it("takes no conversation id that is not one, and cuts what is long", () => {
  const shown = homeThreadOf({ providerThreads: [{ nativeThreadRef: { nativeId: "../../x" } }], messages: Array.from({ length: 50 }, (_, n) => ({ role: "user", text: `${n} ${"a".repeat(5000)}` })) });
  expect(shown.sessionId).toBeUndefined();
  expect(shown.messages).toHaveLength(30);
  expect(shown.messages[0].text.startsWith("20 ")).toBe(true);
  expect(shown.messages[0].text.length).toBe(4000);
});

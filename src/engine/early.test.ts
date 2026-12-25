// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { engineStart } from "@/ipc/engine";
import { noteChats, startEngineEarly } from "./early";

vi.mock("@/ipc/engine", () => ({ engineStart: vi.fn(() => Promise.reject(new Error("engine-absent: x"))) }));

beforeEach(() => {
  localStorage.clear();
  vi.mocked(engineStart).mockClear();
});

it("starts the engine with the window only where the app was left with chats", async () => {
  startEngineEarly();
  await Promise.resolve();
  expect(engineStart).not.toHaveBeenCalled();
  noteChats(true);
  startEngineEarly();
  // An engine that is not there is no news here: the first chat gets it, and says so.
  await vi.waitFor(() => expect(engineStart).toHaveBeenCalledOnce());
  noteChats(false);
  startEngineEarly();
  await Promise.resolve();
  expect(engineStart).toHaveBeenCalledOnce();
});

import { vi } from "vitest";
import type { StepDetail } from "@/engine/toolResult";
import { MODEL_CHOICES } from "@/mission/router";
import type { ChatActions, ChatShown, RefusalAnswer } from "./shown";

/** An empty chat that can talk, for the tests of the chat's parts: a test says only what differs. */
export const shownOf = (extra: Partial<ChatShown> = {}): ChatShown => ({
  name: "Quill",
  link: { state: "ready" },
  rows: [],
  phase: "idle",
  approvals: [],
  questions: [],
  secrets: [],
  outcomeOf: () => "waiting",
  stepFailed: () => false,
  canGoBack: () => false,
  queued: [],
  errors: [],
  draft: "",
  files: [],
  model: MODEL_CHOICES[0].model,
  mode: "auto", threadMode: "auto",
  ...extra,
});

/** Every action a spy that reaches the engine. */
export const actionsOf = () =>
  ({
    setDraft: vi.fn(),
    earlier: vi.fn(),
    send: vi.fn(),
    attach: vi.fn(),
    pasted: vi.fn(),
    retryFile: vi.fn(),
    removeFile: vi.fn(),
    stop: vi.fn(),
    setModel: vi.fn(),
    setEffort: vi.fn(),
    setSwitch: vi.fn(),
    setMode: vi.fn(),
    goOnWithout: vi.fn(() => Promise.resolve<RefusalAnswer>("done")),
    tryPicksAgain: vi.fn(() => Promise.resolve<RefusalAnswer>("done")),
    answer: vi.fn(() => Promise.resolve(true)),
    answerQuestion: vi.fn(() => Promise.resolve(true)),
    dismissQuestion: vi.fn(() => Promise.resolve(true)),
    sendSecret: vi.fn(() => Promise.resolve()),
    goBack: vi.fn(() => Promise.resolve(true)),
    openStep: vi.fn((_id: string): Promise<StepDetail | null> => Promise.resolve(null)),
    sendAgain: vi.fn(),
    discard: vi.fn(),
    retry: vi.fn(),
  close: vi.fn(),
    queue: {
      edit: vi.fn(() => Promise.resolve(true)),
      remove: vi.fn(() => Promise.resolve(true)),
      move: vi.fn(() => Promise.resolve(true)),
      steer: vi.fn(() => Promise.resolve(true)),
      resume: vi.fn(() => Promise.resolve(true)),
    },
    leave: vi.fn(),
    unarchive: vi.fn(() => Promise.resolve(true)),
  }) satisfies ChatActions;

// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = new Map<string, unknown>();
const confirmAction = vi.fn();
const linked = vi.fn();
const link = vi.fn();

vi.mock("@/ipc/db", () => ({
  getSetting: vi.fn((key: string) => Promise.resolve(settings.get(key) ?? null)),
  setSetting: vi.fn((key: string, value: unknown) => {
    settings.set(key, value);
    return Promise.resolve();
  }),
}));
vi.mock("@/components/confirm", () => ({ confirmAction: (request: unknown) => confirmAction(request) }));
vi.mock("@/ipc/geminiExtension", () => ({ geminiExtensionLinked: () => linked(), linkGeminiExtension: () => link() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { offerGeminiExtension } from "./geminiExtension";

const person = { agent: "gemini" as const };

beforeEach(() => {
  settings.clear();
  confirmAction.mockReset();
  linked.mockReset().mockResolvedValue(false);
  link.mockReset().mockResolvedValue(undefined);
});

describe("the one question about Gemini's extension", () => {
  it("links the extension when the person says yes, and never asks again", async () => {
    confirmAction.mockResolvedValue(true);
    await offerGeminiExtension(person);
    expect(confirmAction).toHaveBeenCalledOnce();
    expect(confirmAction.mock.calls[0][0].description).toContain("Gemini");
    expect(link).toHaveBeenCalledOnce();
    await offerGeminiExtension(person);
    expect(confirmAction).toHaveBeenCalledOnce();
  });

  it("links nothing on a no, which is kept as the answer: the question is asked once", async () => {
    confirmAction.mockResolvedValue(false);
    await offerGeminiExtension(person);
    await offerGeminiExtension(person);
    expect(confirmAction).toHaveBeenCalledOnce();
    expect(link).not.toHaveBeenCalled();
  });

  it("asks nothing for a Gemini an agent started, for another CLI, or when Gemini has the extension already", async () => {
    await offerGeminiExtension({ agent: "gemini", spawnedBy: "batman" });
    await offerGeminiExtension({ agent: "gemini", role: "manager" as never });
    await offerGeminiExtension({ agent: "claude" });
    expect(confirmAction).not.toHaveBeenCalled();
    linked.mockResolvedValue(true);
    await offerGeminiExtension(person);
    expect(confirmAction).not.toHaveBeenCalled();
    expect(link).not.toHaveBeenCalled();
    // Linked by hand: nothing to ask later either.
    linked.mockResolvedValue(false);
    await offerGeminiExtension(person);
    expect(confirmAction).not.toHaveBeenCalled();
  });

  it("never stops the launch: a failing link or a failing read leaves Gemini to run as it did", async () => {
    confirmAction.mockResolvedValue(true);
    link.mockRejectedValue(new Error("gemini not found"));
    await expect(offerGeminiExtension(person)).resolves.toBeUndefined();
    settings.clear();
    linked.mockRejectedValue(new Error("no"));
    confirmAction.mockResolvedValue(false);
    await expect(offerGeminiExtension(person)).resolves.toBeUndefined();
  });
});

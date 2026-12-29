/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/attachmentUploads.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { attach, readyToSend, removeAttachment, retryUpload, uploadDone, uploadFailed, uploadProgress, type Attachment } from "../attachments";

/** Files "a", "b"… attached, all uploading. */
const attached = (...ids: string[]) => ids.reduce<Attachment[]>((list, id) => attach(list, { id, name: `${id}.pdf` }), []);
const states = (list: readonly Attachment[]) => list.map((file) => file.state);

describe("a message with files", () => {
  it("waits while one uploads, then goes with all of them in the order attached", () => {
    const one = uploadDone(attached("a", "b"), "b", "upload-b");
    expect(readyToSend(one)).toEqual({ waitsFor: "uploading" });
    expect(readyToSend(uploadDone(one, "a", "upload-a"))).toEqual({ uploadedIds: ["upload-a", "upload-b"] });
    expect(readyToSend([])).toEqual({ uploadedIds: [] });
  });

  it("is held by a failed upload, which says why: it never goes without the file", () => {
    const list = uploadFailed(attached("a", "b"), "a", "The connection was lost");
    expect(states(list)[0]).toEqual({ status: "failed", reason: "The connection was lost" });
    expect(readyToSend(list)).toEqual({ waitsFor: "failed" });
    expect(readyToSend(uploadDone(list, "b", "upload-b"))).toEqual({ waitsFor: "failed" });
  });

  it("uploads a failed file again from the start when retried, and only a failed one", () => {
    const list = uploadFailed(uploadProgress(attached("a", "b"), "a", 0.6), "a", "Server unavailable");
    const again = retryUpload(list, "a");
    expect(states(again)).toEqual([
      { status: "uploading", progress: 0 },
      { status: "uploading", progress: 0 },
    ]);
    const done = uploadDone(again, "a", "upload-a");
    expect(retryUpload(done, "a")).toEqual(done);
  });

  it("stops waiting for a file taken off, which a late answer does not bring back", () => {
    const list = removeAttachment(uploadDone(attached("a", "b"), "a", "upload-a"), "b");
    expect(readyToSend(list)).toEqual({ uploadedIds: ["upload-a"] });
    expect(uploadDone(list, "b", "upload-b")).toEqual(list);
    expect(uploadFailed(list, "b", "too late")).toEqual(list);
    expect(uploadProgress(list, "b", 0.5)).toEqual(list);
  });

  it("holds a file picked twice once, and late progress does not undo a finished upload", () => {
    const twice = attach(attached("a"), { id: "a", name: "a.pdf" });
    expect(twice).toHaveLength(1);
    expect(states(uploadProgress(twice, "a", 1.4))).toEqual([{ status: "uploading", progress: 1 }]);
    const done = uploadDone(twice, "a", "upload-a");
    expect(uploadProgress(done, "a", 0.9)).toEqual(done);
    expect(attach(done, { id: "a", name: "a.pdf" })).toEqual(done);
  });
});

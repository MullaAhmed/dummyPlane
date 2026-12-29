/*
 * Cases ported from upstream v0.1.16, apps/web/src/components/settings/mcpServerForm.logic.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { configOf, draftOf, draftProblem, type ServerConfig } from "../together/tools";

const saved: ServerConfig = { enabled: false, transport: { type: "http", url: "https://tracker.example/mcp", headers: [{ name: "Authorization", value: "", sensitive: true, valueRedacted: true }], oauth: { clientId: "example" } } };

describe("saving a tool server", () => {
  it("keeps a saved secret, moves it on a rename, and keeps what is not edited", () => {
    const draft = draftOf("tracker", saved);
    expect(configOf(draft, saved)).toEqual(saved);
    const renamed = { ...draft, variables: draft.variables.map((one) => ({ ...one, name: "X-Api-Key" })) };
    expect(configOf(renamed, saved).transport).toMatchObject({ headers: [{ name: "X-Api-Key", valueRedacted: true, storedAs: { server: "tracker", variable: "Authorization" } }] });
  });

  it("keeps arguments exactly unless they are edited", () => {
    const args = ["--label", "", "two\nlines"];
    const draft = draftOf("notes", { enabled: true, transport: { type: "stdio", command: "notes-mcp", args, env: [] } });
    expect(configOf(draft).transport).toMatchObject({ args });
    expect(configOf({ ...draft, args: "--label\nnew" }).transport).toMatchObject({ args: ["--label", "new"] });
  });

  it("asks for a secret that was left out, and refuses a name taken or dummyPlane's own", () => {
    const draft = draftOf("tracker", { enabled: true, transport: { type: "http", url: "https://tracker.example/mcp", headers: [{ name: "Authorization", value: "", sensitive: true }] } });
    expect(draftProblem(draft, new Set())).toMatchObject({ field: "variable", reason: "value" });
    expect(draftProblem(draft, new Set(["tracker"]))).toEqual({ field: "name", reason: "taken" });
    expect(draftProblem({ ...draft, name: "dummyplane" }, new Set())).toEqual({ field: "name", reason: "taken" });
  });

  it("accepts a URL that comes from an environment variable, and no other that is none", () => {
    const draft = draftOf("tracker", { enabled: true, transport: { type: "http", url: "${MCP_URL:-https://tracker.example/mcp}", headers: [] } });
    expect(draftProblem(draft, new Set())).toBeUndefined();
    expect(draftProblem({ ...draft, url: "https://mcp.${MCP_DOMAIN}:${MCP_PORT}/mcp" }, new Set())).toBeUndefined();
    expect(draftProblem({ ...draft, url: "tracker.example/mcp?token=${MCP_TOKEN}" }, new Set())).toEqual({ field: "url", reason: "invalid" });
  });
});

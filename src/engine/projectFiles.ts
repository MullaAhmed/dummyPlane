/*
 * How a file is named in a message is upstream v0.1.16's, packages/shared/src/composerTrigger.ts, cut down for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

/** The files of a chat's folder, found by the engine as the Chat view's `@` finds them. */
import { nodesStore, sessionOf } from "@/store/nodes";
import { engineLink } from "./link";

export interface ProjectFile {
  /** From the chat's folder, with forward slashes. */
  path: string;
  folder: boolean;
}

/** As many as the Chat view asks for, and the longest words the engine takes. */
const LIMIT = 80;
const LONGEST = 256;

/** The files and folders whose path fits `query`, the best first; some of them for no query. Rejects when the engine cannot be asked. */
export async function findFiles(nodeId: string, query: string): Promise<ProjectFile[]> {
  const cwd = sessionOf(nodesStore.getState().nodes[nodeId])?.cwd;
  if (!engineLink.connection || !cwd) throw new Error("The engine is out of reach");
  const { entries } = await engineLink.connection.call<{ entries: { path: string; kind: string }[] }>("projects.searchEntries", { cwd, query: query.trim().slice(0, LONGEST), limit: LIMIT });
  return entries.map(({ path, kind }) => ({ path, folder: kind === "directory" }));
}

export const nameOfPath = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);

/**
 * The file as a message names it, `[guard.ts](src/auth/guard.ts)`: the Chat view writes the same and draws it as a chip. A
 * bare name (`Makefile`), or one that reads as an address, is marked as a path by `./`.
 */
export function fileLink(path: string): string {
  const label = nameOfPath(path).replace(/[\\[\]*_~&`<]/g, (sign) => (sign === "[" ? "&#91;" : sign === "]" ? "&#93;" : `\\${sign}`));
  const to = encodeURI(path).replace(/[()&#?\\]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`);
  const plain = !/^[a-z][a-z\d+.-]*:/i.test(path) && /[/.]/.test(path);
  return `[${label}](${plain ? to : `./${to}`})`;
}

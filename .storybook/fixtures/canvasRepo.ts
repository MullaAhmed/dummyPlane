/*
 * The example repository the review panel, the git window and the history read: changed files, a diff, a history.
 */
import type { LogEntry, RepoState } from "@/ipc/repo";
import type { ChangedFile } from "@/ipc/review";
import type { IpcAnswers } from "../mocks/ipc";

export const CHANGED: ChangedFile[] = [
  { path: "src/auth/session.ts", oldPath: null, status: "modified", added: 24, removed: 6 },
  { path: "src/auth/cookie.ts", oldPath: null, status: "added", added: 41, removed: 0 },
  { path: "src/pages/sign-in.tsx", oldPath: "src/pages/login.tsx", status: "renamed", added: 8, removed: 8 },
  { path: "docs/sign-in.md", oldPath: null, status: "untracked", added: 30, removed: 0 },
  { path: "src/auth/legacy.ts", oldPath: null, status: "deleted", added: 0, removed: 88 },
  { path: "public/logo.png", oldPath: null, status: "modified", added: null, removed: null },
];

export const DIFF = `diff --git a/src/auth/session.ts b/src/auth/session.ts
index 1111111..2222222 100644
--- a/src/auth/session.ts
+++ b/src/auth/session.ts
@@ -12,7 +12,9 @@ export async function signIn(user: User) {
   const session = await createSession(user.id);
-  return redirect("/");
+  setCookie("session", session.token, { httpOnly: true, secure: true });
+  log.info("signed in", { user: user.id });
+  return redirect(user.next ?? "/");
 }
 
 export async function signOut() {
@@ -40,4 +42,6 @@ export async function signOut() {
   await dropSession();
+  clearCookie("session");
   return redirect("/sign-in");
 }
`;

export function repoState(patch: Partial<RepoState> = {}): RepoState {
  return {
    branch: "feat/sign-in",
    upstream: "origin/feat/sign-in",
    ahead: 2,
    behind: 0,
    pushTo: "origin/feat/sign-in",
    head: "a1b2c3d",
    noPush: null,
    files: CHANGED,
    stamps: Object.fromEntries(CHANGED.map((f) => [f.path, "s"])),
    truncated: false,
    ...patch,
  };
}

const HOUR = 3600;
const entry = (hash: string, subject: string, parents: string[], age: number, refs: LogEntry["refs"] = [], author = "Hulk"): LogEntry => ({
  hash: hash.padEnd(40, "0"),
  shortHash: hash,
  author,
  date: Math.round(Date.now() / 1000) - age * HOUR,
  subject,
  parents: parents.map((p) => p.padEnd(40, "0")),
  refs,
});

export const history = (): LogEntry[] => [
  entry("a1b2c3d", "feat(auth): set the session cookie on sign-in", ["9f8e7d6"], 1, [{ kind: "branch", name: "feat/sign-in", current: true }]),
  entry("9f8e7d6", "Merge branch 'sign-in-page' into feat/sign-in", ["4a4a4a4", "5b5b5b5"], 3),
  entry("4a4a4a4", "feat(auth): sign-in endpoints", ["1c2d3e4"], 5, [{ kind: "remote", name: "origin/feat/sign-in", current: false }], "Thor"),
  entry("5b5b5b5", "feat(page): the sign-in form and its errors", ["1c2d3e4"], 6, [], "Storm"),
  entry("1c2d3e4", "chore: release v0.3.0", ["0d0d0d0"], 30, [{ kind: "tag", name: "v0.3.0", current: false }, { kind: "branch", name: "main", current: false }]),
  entry("0d0d0d0", "docs: how to run the tests, a commit message long enough that the row has to cut it somewhere before the date", [], 80, [], "Loki"),
];

export const repoIpc = (patch: Partial<RepoState> = {}): IpcAnswers => ({
  repo_state: repoState(patch),
  repo_history: history(),
  repo_branches: ["feat/sign-in", "main", "fix/redirect"],
  review_file_diff: DIFF,
});

export const reviewIpc = (files: ChangedFile[] = CHANGED): IpcAnswers => ({
  review_default_base: "origin/main",
  review_changes: { compared: "a1b2c3d", files, truncated: false },
  review_file_diff: DIFF,
  review_files: { files: ["README.md", "package.json", "src/app.tsx", "src/auth/cookie.ts", "src/auth/session.ts", "src/pages/sign-in.tsx"], truncated: false },
  review_read_file: { text: "export const TTL = 60 * 60 * 24 * 30;\n\nexport function setCookie(name: string, value: string) {\n  document.cookie = `${name}=${value}; Secure`;\n}\n", size: 140, truncated: false },
});

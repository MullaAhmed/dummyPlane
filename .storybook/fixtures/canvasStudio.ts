/*
 * What the Studio's stories stand on: open files with their sessions, and the disk they were read from.
 */
import { createFileSession, type FileSession, type SessionState, type StudioIo } from "@/studio/fileSession";
import { studioStore } from "@/studio/studioStore";
import { PROJECT_ID } from "./names";

export interface TabSeed {
  path: string;
  /** As the disk has it. */
  text: string;
  /** As the editor has it; `text` when nothing changed. */
  draft?: string;
  /** More of the session's state: disk, saving, error… */
  patch?: Partial<SessionState>;
}

/** A session holding `seed`, over a disk that says what `seed.text` says. */
export function exampleSession(seed: TabSeed): FileSession {
  const io: StudioIo = {
    read: async () => ({ text: seed.text, version: "1" }),
    version: async () => "1",
    write: async () => ({ status: "saved", version: "2" }),
  };
  const session = createFileSession(io);
  session.setState({
    file: seed.path,
    loading: false,
    baseline: seed.text,
    raw: seed.text,
    draft: seed.draft ?? seed.text,
    version: "1",
    revision: { id: 1, kind: "open" },
    ...seed.patch,
  });
  return session;
}

/** The open tabs of the example project, the first on screen. */
export function seedTabs(tabs: readonly TabSeed[]) {
  studioStore.setState({
    project: PROJECT_ID,
    tabsFor: PROJECT_ID,
    tabs: tabs.map((seed) => ({ path: seed.path, session: exampleSession(seed) })),
    active: tabs[0]?.path ?? null,
  });
}

seedTabs.quit = () => studioStore.setState({ quitting: true });

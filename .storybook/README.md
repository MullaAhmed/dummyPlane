# dummyPlane's Storybook

Every component of the app, each state of it on its own, in both themes, without the app, Rust or a real agent. It
opens on **Components**, a picture of each by area; this page is for who writes stories.

Storybook 11 (`@storybook/react-vite` 11.0.7, the first line that peers Vite 8), with `@storybook/addon-docs`. It
loads the app's own `vite.config.ts` (React, Tailwind 4, the `@` alias, the Excalidraw rewrites) and the app's
stylesheet whole (`src/index.css`), so a component looks exactly as it does in the app.

## Run it

| What | Command (where the `pnpm` shim is broken, `bunx pnpm@10.12.1` in place of `pnpm`: Storybook itself looks for a package manager, so running it through node fails there) |
| --- | --- |
| Dev server, http://localhost:6006 | `pnpm storybook` |
| Static build, into `storybook-static/` (git-ignored) | `pnpm build-storybook` |
| The pictures of the Components page, into `.storybook/thumbs/` (git-ignored) | `node .storybook/scripts/thumbs.mjs` after a build, or `--from=http://127.0.0.1:6006` with the dev server on (`pnpm storybook:thumbs`) |
| One story alone, for a screenshot | `iframe.html?id=agents-agentspanel--mixed&viewMode=story&globals=palette:calm;ground:aurora` |

The toolbar has the app's themes (read from `PALETTES`, `src/app/theme.ts`: one added there shows up here) and its
backgrounds (Plain, then `BUILT_IN_GROUNDS`). They are set the way the app sets them, through its stores, so
`data-palette`, `data-theme`, `color-scheme` and `data-ground` on `<html>` and the components reading `usePalette()`
agree. A story that only makes sense in one theme, or over a picture, pins it: `globals: { palette: "calm" }`,
`globals: { ground: "aurora" }`. Storybook's own frame and its Docs pages wear the same two themes (`look.ts`).

## Where a story lives, and its title

- **Beside its component, same base name**: `src/agents/AgentsPanel.tsx` → `src/agents/AgentsPanel.stories.tsx`,
  `src/components/ui/button.tsx` → `button.stories.tsx`. Nowhere else: `main.ts` only collects `src/**/*.stories.tsx`.
- **The title is the area, then the component** (the sidebar's tree):

  | Source folder | Title |
  | --- | --- |
  | `components/ui/`, `components/` | `Primitives/Button`, `Primitives/EmptyState` |
  | `nodes/<kind>/` | `Nodes/Terminal/StatusDot`, `Nodes/Kanban/Card`, `Nodes/Note/…` |
  | `openui/` | `Outputs/…` |
  | `agents/` · `notifications/` · `autonomy/` · `accounts/` | `Agents/AgentsPanel` · `Notifications/…` · `Autonomy/…` · `Accounts/…` |
  | `shell/` · `commands/` | `Shell/TitleBar` · `Commands/Palette` |
  | `home/` | `Home/…` |
  | `canvas/` · `menus/`, `radial/` | `Canvas/…` · `Menus/…` |
  | `fleet/`, `mission/` · `fleetTypes/` | `Fleet/…` · `Fleets/…` (Settings › Fleets) |
  | `settings/` · `agentPresets/`, `presets/` | `Settings/…` · `Presets/NewPresetDialog` |
  | `plugins/` · `skills/` · `memory/` · `notes/` · `suggestions/` | `Plugins/…` · `Skills/…` · `Memory/…` · `Notes/…` · `Suggestions/…` |
  | `studio/` · `review/` · `git/` · `loops/` · `widget/` | `Studio/…` · `Review/…` · `Git/…` · `Loops/…` · `Widget/…` |
  | `redesign/` | `Redesign/…`: a picture of it before beside the real component (Compare) |

- **Every state worth seeing is its own story**, named for the state: `Empty`, `Loading`, `Error`, `LongText`, one per
  status (`Working`, `Waiting`, `Ready`, `Done`, `Stopped`…), `Disabled`, a filter on, a menu open. A story that shows
  several states side by side (`AllStates`, `VariantsBySize`) comes in addition, never instead.
- A one-line doc comment above each story says what to look at: it is the story's description on its Docs page.
- A component the app keeps but shows nowhere has `tags: ["off-screen"]` on its meta: its card in the gallery says so, and
  the sidebar's tag filter hides or keeps them. Take the tag off when the app shows it again.
- Every component gets a Docs page (`tags: ["autodocs"]`), each story in its own frame: give a tall one room with
  `parameters: { docs: { story: { height: "720px" } } }`.

## What a story stands on

The global decorator (`decorators.tsx`) wraps every story as `App.tsx` wraps the app (the hints' `TooltipProvider`,
the toasts' `AppToaster`) on the app's ground. Two parameters choose it:

- `ground`: `"canvas"` (default: the canvas colour and its dots, the background's picture when one is chosen), `"plain"` (no dots),
  `"none"` (the story brings its own, e.g. a full screen that has `dp-ambient`).
- `pad`: the room around the story in px, 24 by default; 0 for a panel that places itself (`absolute`), which then
  needs a box with a height: see `InLane` in `src/agents/AgentsPanel.stories.tsx`.

## Fixtures: the state a story starts from

Before each story, **every zustand store of `src/` is back to the state it was made with** (Storybook resolves the
app's `zustand` to `mocks/zustand.ts`, which keeps each store made), the backend is back to its defaults, and the
toolbar's palette is set. Then the story's fixtures are laid in. Give them as a parameter, at the file's level, the
story's, or both (Storybook merges them field by field; a story's field wins):

```tsx
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, exampleProjects, withFixtures } from "@sb/fixtures";

const meta = {
  title: "Agents/AgentsPanel",
  component: AgentsPanel,
  parameters: { ...withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, projects: exampleProjects() }) },
} satisfies Meta<typeof AgentsPanel>;

export const WaitingFilter: Story = {
  parameters: withFixtures({ agents: EXAMPLE_AGENTS, apply: () => agentsPanelStore.setState({ filter: "waiting" }) }),
};
```

`withFixtures({...})` takes (`.storybook/fixtures/index.ts`, `Fixtures`):

| Field | What it lays in |
| --- | --- |
| `agents: AgentSeed[]` | Terminal agents on the canvas on screen: nodes, process status, activity, RAM (`seedAgents`) |
| `groups: GroupSeed[]` | Their groups (frames): an agent's `group` names one |
| `projects: Project[]`, `open`, `workspaces` | The projects (home, switcher) and the one open (its first by default; `null`: the home screen) |
| `notifications: NotificationEntry[]` | The bell's history, newest first |
| `presets: ProjectPresets` | The open project's agent presets, read |
| `settings: Record<string, unknown>` | Settings Rust keeps (`get_setting`). Never `ui.theme`: that is the toolbar's |
| `ipc: IpcAnswers` | Answers of Tauri commands (below) |
| `apply: () => void` | Last: any store the fields do not cover, `someStore.setState({...})` |

An `AgentSeed` is `{ id, name, agent?, state, minutes?, message?, summary?, group?, ramGb?, payload? }`, its `state` one
of `working`, `waiting`, `ready`, `done`, `blocked`, `failed`, `booting`, `starting`, `stopped`, `exited`, `error`
(each sets every store the app reads that state from; see the comment on `AgentState`).

Ready-made, from `@sb/fixtures`:

- `EXAMPLE_AGENTS` (Hulk, Thor, Wanda, Rogue, Storm, Nehemia, Loki, Sif: every state, four CLIs), `EXAMPLE_GROUPS`
- `exampleProjects()` (example-project, dummyPlane, dummyindex), `EXAMPLE_WORKSPACES`
- `examplePresets()`, `preset(id, name, patch)`
- `exampleNotifications()`
- `exampleWorld()`: all of the above at once, for a shell or a full screen
- `LONG_TEXT`, `PROJECT_ID`, `WORKSPACE_ID`, `EXAMPLE_FOLDER`, `AGENT_NAMES`, `PROJECT_NAMES`
- the seeders themselves, for `apply` or a play function: `seedAgents`, `seedProjects`, `seedNotifications`,
  `seedPresets`, `terminalRecord`, `agentAnswers`

A fixture another area needs (a Kanban board, an output, a Fleet's mission, the memory's facts) goes in a new file of
`.storybook/fixtures/`, exported from its `index.ts`, with an `example…()` and a `seed…()`, as the ones here.

## The backend: answering Tauri commands

Components call Rust through `invoke`; in Storybook every call lands in `mocks/ipc.ts`. Its defaults let any component
mount quiet (settings map, empty lists, no process running). A story answers more, or otherwise, with `ipc`:

```tsx
import { fails, withFixtures } from "@sb/fixtures";

export const LoadError: Story = {
  parameters: withFixtures({
    ipc: {
      list_projects: [],                                  // a value
      agent_processes: ({ nodeId }) => PROCESSES[nodeId as string] ?? [], // a function of the args (may be async)
      memory_learned: fails("io", "The memory folder could not be read."), // a failure, as Rust's AppError
      notes_all: () => new Promise(() => {}),             // never answers: the Loading state
    },
  }),
};
```

A command no answer covers returns `null` (an empty list for `list_*`, `*_list`, `*_snapshot`) and is said once in the
console, `[ipc] no answer for "…"`, and listed in `window.__unmocked`: look there first when a story renders wrong.
`settings` (the map behind `get_setting`) and `answerIpc({...})` are exported for a play function.

## Before and now

`<Compare before="agents-alone" palette={globals.palette} height={620}>…the real component…</Compare>`
(`@sb/blocks/Compare`) shows a picture taken before a change beside the component as it is now. The PNGs are never in
the repo: Storybook serves the `before*` folders of `STORYBOOK_REDESIGN_DIR` (or of the folder named in the git-ignored
`.storybook/redesign-dir.local`) at `/redesign/<folder>/`. Without it, the left side says so and nothing breaks.

## Never

- **Never a real name.** Only the names of `fixtures/names.ts`: projects example-project, dummyPlane, dummyindex;
  agents Hulk, Thor, Wanda, Rogue, Storm, Nehemia, Loki, Sif. No company, client or other project of the user, in a
  story, a fixture, a title or a commit.
- **Never the user's data**: no copy of a seed, a sample of their outputs, their memory or a screenshot of their app.
- **Never change a component for its story.** A story renders what the app renders; if it cannot be reached by props,
  stores or IPC answers, say so in your report rather than add a prop.
- **Never a store action that saves** (`nodesStore.create`, `setThemeChoice`…): set the state (`seed…`, `setState`).
- **Never a relative import of `.storybook`**: `@sb/fixtures`, `@sb/blocks/Compare`, `@sb/mocks/ipc`.
- Never `vitest` in a story, never a `.stories.tsx` outside `src/`, never `storybook-static/` or a PNG in a commit.

## What the repo's checks do with stories

- `vitest` does not collect `*.stories.tsx` (its pattern is `*.test.*`).
- The source sweeps of `src/theme/*.test.ts` and the i18n tests (`sourceFiles()`, `src/theme/cssBlocks.ts`) skip
  `*.stories.tsx`: a story may hold plain words and inline styles. The components they show are still swept.
- `tsc` checks stories and `.storybook/` (`tsconfig.json` includes both): `node node_modules/typescript/bin/tsc -p . --noEmit`.
- Before a commit: `tsc`, then the static build, which fails on a story that does not compile.

## Known limits

- **Reduced motion** has no toolbar switch: it is a media query. Use DevTools › Rendering › Emulate CSS
  `prefers-reduced-motion`, or start headless Chrome with `--force-prefers-reduced-motion` for a shot.
- The sidebar switches stories in one page, where a module's own variables (a `Map`, a `let`, a kept promise)
  outlive the store reset. `forgetStoryBefore` (`preview.tsx`) handles the known ones: it fails every IPC answer still
  owed (so a Loading story just returns `new Promise(() => {})`), forgets the accounts read, the scenes read, the
  worktrees read, the live processes known, the agent-change toasts, the open note and the half-typed skill. A story that depends on another one
  sets it in `apply`, or adds it there; a shot of each story in a page of its own does not show such a leak.
- The sidebar's order is `storySorts` in `main.ts`.
- Alt+→ (the manager's next story) does nothing while focus is in a field of the story on screen (an open dialog's
  first field, say), as in any Storybook: click the sidebar, or click out of the field first. A Docs page whose frames
  open a dialog keeps focus in that frame for the same reason (kept on purpose: the frames show their focus).
- A waiting agent's dot breathes: two shots of the same story may differ by its opacity.

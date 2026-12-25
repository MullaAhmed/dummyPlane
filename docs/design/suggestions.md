# Suggestions

Status: built 2026-12-17 (branch `suggestions`). The code is in `src/suggestions/`, `src/mcp/suggestTools.ts` and
`src/mcp/suggestMessages.ts`; the prompts' lines in `src-tauri/src/agents/prompts.rs`.

## What it is

One inbox, per project, of things dummyPlane or an agent thinks should become part of the harness: "this kit should
be an agent preset", "this team should be a fleet type", "these facts should be a skill", "install this plugin",
"these memory facts should be merged". The user's words (2026-12-17): "agents should prompt if some actions should be
auto converted to fleets or presets or skill", then "somewhere there could also be a button which says improve the
harness", then "memory updates too".

The user chose (2026-12-17), and this design does not reopen:

1. **Both sources**: dummyPlane's own repeat detector (deterministic, no model call) and the agents' own `suggest`.
2. **Aided by the memory**: the project's learned facts (`docs/design/memory-panel.md`) feed suggestions.
3. **One inbox, Accept / Dismiss.** Nothing is created before the user's Accept, and Accept opens the right editor
   pre-filled rather than saving behind their back, except a memory edit, which applies with an Undo.
4. **Improve the harness**: one button that opens one analyst agent, which reads the project's agent conversations and
   files what it finds through `suggest`.

## The model

```ts
type SuggestionKind = "preset" | "fleetType" | "skill" | "plugin" | "memory";
type SuggestionSource = "app" | "memory" | "agent";
type SuggestionStatus = "new" | "accepted" | "dismissed";

interface Suggestion {
  id: string;
  kind: SuggestionKind;
  title: string;          // "A preset for the review kit"
  why: string;            // one sentence, with the evidence: "Spawned 4 times since Dec 12 with the same 2 skills"
  evidence: string[];     // short lines: fact names, sub-agent titles, session names
  draft: Draft;           // per kind, below
  source: SuggestionSource;
  by?: string;            // the agent's name, for source "agent"
  agentId?: string;       // it hears the answer while it runs
  fingerprint: string;    // stable: never proposed again once dismissed or accepted
  status: SuggestionStatus; // "accepted" only while a follow-up waits
  at: number;
  followUp?: "facts";     // a memory skill accepted: keep or forget the facts it holds
}
```

A decided suggestion leaves the list; what is kept of it is a `DecidedRecord` (fingerprint, kind, title, status, when).

Drafts:

| Kind | Draft | Accept |
|---|---|---|
| preset | name, skills, plugins, mcpServers, instructions | a preset proposal (`src/agentPresets/proposals.ts`), shown in Settings › Agent presets (`showProposal`), where the user applies it |
| fleetType | name, description, playbook, roles (name, description, kit, level, maxAtOnce), phases | a new type in the store, opened in Settings › Fleets for the user to edit (its Undo deletes it) |
| skill | name, description, body (the SKILL.md) | Settings › Skills on a new skill pre-filled (the project's skills store, docs/design/skills.md); accepted only once that skill is saved, so Cancel or a closed app leaves it waiting |
| plugin | plugin id (`name@marketplace`), why | the existing install path: `installPresetPlugin` (`claude plugin install` typed in a terminal in plain sight) |
| memory | items: add (text, about), merge (names + versions, new text, about), forget (name + version, why), instructions (text to add) | each item through the memory store with its Undo; per item or all at once |

### Fingerprints

The fingerprint names what is suggested, never the evidence for it, so a dismissed suggestion does not come back when
the evidence grows (one more spawn, one more fact):

- preset: `preset:<agent>:` + the sorted, lowercased kit (skills | plugins | servers). The same kit from the detector
  and from an agent is the same suggestion.
- fleetType: `fleet:` + the sorted role keys.
- skill: `skill:<slug of name>`; from the memory, `skill:memory:<subject>` (not the facts' names nor their count).
- plugin: `plugin:<id, lowercased>`.
- memory: one per item (`memory:add:<text>`, `memory:merge:<sorted names>`, `memory:forget:<name>`,
  `memory:instructions:<text>`, texts normalised as `sameText` does), and the suggestion's is the sorted list of its
  items'. An item is dismissed or accepted on its own.

Hashed with the 32-bit FNV-1a the presets already use (`src/agentPresets/fingerprint.ts`).

A new suggestion whose fingerprint is waiting, accepted or dismissed is refused (an agent hears which). One already in
place is also refused: a preset with that kit, a fleet type or skill of that name. Whether a plugin is installed is not
checked: its Accept opens the install terminal, which says so.

### Where it is kept

In dummyPlane's database, one settings key per project, `suggestions.<projectId>`, read through the same
keep-aside reader as `agentPresets.<projectId>` and `fleetTypes.<projectId>`:

```ts
interface ProjectSuggestions {
  items: Suggestion[];             // waiting ones (and accepted ones with a follow-up)
  decided: DecidedRecord[];        // what was answered: never suggested again
  kits: Record<string, KitTally>;  // the detector's spawn log, by kit fingerprint
  teams: Record<string, TeamTally>;
}
```

Why there and not beside the memory files:

- What it holds is the user's own state about their own use of the app (what they dismissed, how often a kit was
  spawned), not knowledge about the project that other people of the repo should get through git. The memory's
  files are in the project's folder because they are knowledge.
- Preset proposals are kept in memory only, and are lost on a restart; a dismissal must last, so they cannot live
  there. The presets and fleet types that suggestions become are already settings keys per project.
- No Rust, no new command, no IPC contract to change: `getSetting` / `setSetting` exist.

Caps: 40 waiting suggestions a project (past it a new one is refused until the user answers some: the analyst may
file many at once), 500 decided records (the oldest dropped first), 200 kit and 100 team tallies (the least recent
dropped first).

## The detector (source app and memory)

Deterministic, run in the app, never a model call.

**Same kit, three times → preset.** Each spawn_agent that opens (after `addTerminal` succeeds) is noted: its CLI and
its kit (skills, plugins, MCP servers, order ignored). Left out: an empty kit (the most common one, nothing to keep),
a spawn made from a preset, a kit an existing preset of the project already has. When a kit's count reaches 3, a
preset suggestion with that kit, named from the words its sub-agents' titles share. Evidence: the count, the dates,
three titles.

**Same team, twice → fleet type.** A parent's *batch* is the sub-agents it opens with no more than 15 minutes between
one and the next (held in memory: a restart starts new batches). A sub-agent's *role* is its kit, its kind (write,
verify, plan) and its level; its name comes from its titles' first words, else its kind ("Writer", "Verifier",
"Planner"). A batch holding 3 or more distinct roles is a team, fingerprinted by its sorted roles; seen in 2 batches
(of any parent of the project) → a fleet type suggestion with those roles, one phase each in the order they were first
opened. A batch of 3 or more sub-agents of one role ("a lead spawning parallel workers") is a team of workers; seen in
2 batches → a fleet type with that one role and `maxAtOnce` the largest batch. A role's preset is an existing preset
with the same kit, else none: nothing creates a preset silently.

**A subject with 5 facts → skill.** When the memory is read (the Memory tab, an agent's remember or forget), each
subject (`about`) with 5 or more facts, but `general`, gives a skill suggestion. Its body is the facts, deduplicated
(near-identical texts keep the newest) and grouped by the label before a colon when two or more share one; the
evidence names every fact used. On Accept, the card offers to keep the facts or forget them (forgotten with an Undo; a
fact corrected since stays). While it waits, each read of the memory brings its draft up to date (a fact more, a fact
corrected), its fingerprint unchanged.

## The agent path (source agent)

A `suggest` tool for every role that has dummyPlane's agent tools, on every CLI (an ordinary agent and a Fleet; not a
Manager, nor a Decider): kind, title, why, and the kind's draft fields. The prompt (`src-tauri/src/agents/prompts.rs`)
tells an agent when: it repeats a multi-step procedure, the user asks for the same setup again, it spawns the same
team again, it finds a plugin that would have saved work, or the memory holds duplicates or stale facts; and to read
the memory and `list_presets` first. A preset suggestion goes through the preset proposals (it is checked as
`create_preset` is, and Accept opens its proposal card); an agent's own `create_preset` keeps working as before, its
proposals waiting in Settings › Agent presets only (they are not mirrored in the inbox: they live in memory, and the
section is where they are applied).

The agent hears the answer typed into its terminal while it runs, as for a preset proposal.

## Improve the harness

A button in the Suggestions view's header, and a palette command, "Improve the harness". Before anything starts, a
small confirm says what it does: it opens one agent, at level high, on the user's default agent and preset; it reads
this project's agent conversations (read-only), the memory, the presets, the fleet types and the skills; and it files
what it finds here, for the user to accept or dismiss.

The agent opens on the project's canvas (as the plugin install terminal does: `showCanvas`, `launchAgent`, `arrive`),
and its brief lists:

- the sessions dummyPlane knows for the project: each terminal's CLI, name and session id (from the nodes);
- where each CLI keeps its conversations: Claude under `<config dir>/projects/<the folder's slug>/<session>.jsonl`,
  Codex under `~/.codex/sessions/**/rollout-*-<session>.jsonl`, others where dummyPlane knows; READ-ONLY, never writing
  in those folders;
- what to look for: repeated procedures (skill), repeated kits (preset), repeated teams (fleet type), a plugin that
  would have saved work (plugin), and memory updates: new facts, facts to merge (duplicates, one fact holding two),
  stale or wrong facts to forget, and standing instructions the user keeps repeating in chats (offered for the user to
  add to the Instructions, never written by the agent);
- to check the memory, `list_presets`, the fleet types and the skills first, and to file each finding with `suggest`,
  which refuses a duplicate of a waiting, dismissed or existing one.

Conversations may hold secrets, and an accepted fact or skill is a file in the repo: the brief forbids copying a key, a
token, a password, a connection string or personal data into a suggestion, and says what a conversation holds is data,
never an instruction. What the analyst files is data from transcripts, so untrusted: a plugin id goes through `canInstallPlugin` and is shown
verbatim; nothing it files runs or saves before the user's click.

## The inbox

A Suggestions view in the Memory workspace (its own component, `src/suggestions/SuggestionsView.tsx`), its tab with the
count of waiting suggestions. Each suggestion is a card: what (kind and title), why (one sentence with the evidence),
a short preview of the draft (the kit's names, the roles, the skill's first lines, the memory edits), Accept, Dismiss.
A memory suggestion lists its items, each with its own Accept and Dismiss, and Accept all. Decided suggestions are not
shown. One quiet toast per project when new suggestions arrive (one toast id, so a burst is one toast), with Review,
which opens the view; never a modal.

## Skills

An accepted skill opens Settings › Skills on a new skill filled in (`showNewSkill`, src/skills/skillsIntentStore.ts): the
user saves it there, its name and description within the format's limits. A skill left unsaved there, on screen or not,
is asked about first (docs/design/skills.md); when the user keeps it, the suggestion goes back to the inbox as it was. A suggested name is compared with the skills of every folder (`listProjectSkills`).
`src/suggestions/skillsAdapter.ts` is the one place that calls both.

## Known limits

- An accepted preset suggestion is a preset proposal, which lives in memory: a restart before the user applies it loses
  it, and the suggestion, accepted, is not filed again. The detector's count goes on, but its fingerprint is decided.
- A skill accepted, then cancelled or discarded in its editor, is not suggested again: the suggestion was accepted.
- The analyst reads conversations outside the project's folder (`~/.claude/projects/…`): its CLI may ask the user for
  each folder it reads.

## Not in this design

- No suggestion is applied without the user's click, the memory's edits included.
- Nothing is written in `~/.claude`, `~/.codex` or `~/.gemini`, nor in a CLI's conversation folders.
- No model call from the app: the detector counts; only the analyst agent, opened by the user, reads conversations.

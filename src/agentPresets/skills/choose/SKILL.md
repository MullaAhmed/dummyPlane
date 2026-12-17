---
name: dummyplane-presets
description: How to give each sub-agent the right kit in spawn_agent when the repo has agent presets. Covers naming a preset, relying on the Sub-agent default, giving the three lists, and proposing a preset when none fits. Read it before your first spawn_agent with preset; preset_guide returns it.
---

# Choosing a preset for a sub-agent

A preset is a kit the user set up in advance for one kind of agent. It holds a model, effort, permission, skills, plugins, MCP servers, subagents and instructions. In a repo that has presets, spawn_agent's description lists them, one line each:
- the name;
- [Sub-agent default] when it is that preset;
- the model, or "router";
- what it carries;
- what it is for: its description, or the first line of its instructions when it has none.

list_presets gives everything one preset sets.

## The three ways to give a kit

| You give spawn_agent | The sub-agent gets | Use it when |
|---|---|---|
| `preset: "<name>"` alone | that kit and nothing else | a preset's purpose matches the sub-task |
| neither preset nor lists | the repo's Sub-agent default; refused when there is none | routine work the default was set up for |
| `skills`, `mcp_servers`, `plugins` | exactly those, as installed_extras names them | no preset fits, or the task needs a kit no preset has |

A preset given together with the lists is refused. A sub-agent with role "manager" takes no preset; the sub-agents it opens may take one.

## Picking, step by step

1. **Name the sub-task's job in a few words**: review a page, write tests, fix a bug, research, verify a build.
2. **Match on purpose first, then on kit.** A preset's name and that last line say what it is for. Its kit then has to carry what the job needs, for example a browser MCP server to review a page, or a design skill to judge a design.
3. **One clear match: name it.** If several match, take the narrowest one that covers the task. A lean kit keeps the sub-agent's context small and its tools few.
4. **No match:**
   - For routine work in a repo with a Sub-agent default, give neither a preset nor the lists.
   - Otherwise call installed_extras and give the three lists. Give only what the task needs, and [] for a kind it needs none of.
5. **Don't stretch a preset.** Its instructions open the sub-agent's system prompt. A reviewer's preset given to a fixer steers the fixer to review instead of fix. When the role differs, use the lists.

## What a preset decides for you

- **Model.** A preset that names a model wins over level, and spawn_agent's answer says so. A preset left to the router takes your level, so still give level on every call and rate the task.
- **Permission.** A preset's permission wins over yours. A preset set to "work" runs commands without asking, even under your "ask". Name such a preset only for work the user would let run unasked. When in doubt, use the lists: the sub-agent then inherits your permission.
- **Instructions.** The preset's instructions come first in the sub-agent's prompt. Your task adds what is specific to this sub-task. Do not repeat the preset's instructions in it.
- **Missing items.** A preset may name something this folder lacks. The sub-agent still launches, without that item, and its terminal shows "N missing". If the task cannot be done without the item, tell the user instead of spawning.

## Claude only, for spawn_agent

spawn_agent's preset takes Claude presets only, and only while your sub-agents run Claude. list_presets also shows the presets of the other CLIs, which the user starts from the Presets panel.

## When no preset fits, again and again

You may keep giving the same lists for the same kind of sub-task. If so, propose a preset for it with create_preset: a name, a reason and the kit. Nothing is saved until the user applies it in Settings › Agent presets. To improve a preset that is close but falls short, use update_preset. preset_guide with topic research says how to find and vet better extras on the web first.

The Default and the Sub-agent default are the user's to pick, in Settings or the Presets panel. Never set them, and never ask an agent to.

## Examples

| Sub-task | Kit |
|---|---|
| Screenshot the login page at three sizes and report what breaks | a Frontend reviewer preset (a browser MCP server, design skills) |
| Run the test suite and report the failures | a lean preset with no extras, or `[]` `[]` `[]`; level medium, kind verify |
| Rename a function across the codebase | the Sub-agent default if it is a plain coder, else `[]` `[]` `[]` |
| Find a skill that parses PDFs | a Skill scout preset if the repo has one, else the lists |
| Hand out five cards to sub-agents | role "manager" with the lists; its sub-agents take presets |

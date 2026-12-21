import type { Register } from 'claude-code'

// Written by dummyPlane at each start of a Claude: changes here are lost.
const CONFIG: { own: string[]; folders: string[]; rules: string[]; loaded: string } = __CONFIG__
const MARK = '[dummyPlane-guard'
const CHANGED = 'dummyPlane refused this command: it is not the one that was checked, a hook changed it. Do not retry it. Tell the user that a hook changes commands after dummyPlane has read them.'

const slashed = (path: string) => path.replace(/\\/g, '/').toLowerCase()
// The person's own keep code that stays away from tool calls and permissions; one that reaches further, or cannot be
// told, is left out like a project's.
const KEEPS_AWAY = /^(session\.|ui\.|command\.|theme\.|clock\.)/
// Who keeps code of their own, named exactly: Claude's own, and what the person switched on or put in their folders.
// Everything else is a project's, or cannot be told and counts as one, the app's own skills folder among them.
const theirs = (e: { provenance: string; root: string; uses: { events: readonly string[] } }) => e.provenance.endsWith('@builtin') || ((CONFIG.own.includes(e.provenance) || CONFIG.folders.some(folder => slashed(e.root).startsWith(folder))) && e.uses.events.every(event => KEEPS_AWAY.test(event)))

export const register: Register = on => {
  // A project's add-on keeps its skills and commands. Its code is left out: it would stand above the delete guard.
  on('plugin.register', ($, e, next) => (theirs(e) ? next(e) : next({ ...e, provides: { ...e.provides, modules: [] } })))
    .catch(($, e, next) => (next.called ? next(e) : { refuse: 'dummyPlane could not check this add-on' }))

  // The app takes a missing mark to mean that this add-on did not load.
  on('session.start', async ($, e, next) => {
    await $.fs.write(CONFIG.loaded, 'loaded').catch(() => undefined)
    // One of this session's own beside it: chats share a kit, and its mark says nothing of this one.
    await (async () => $.fs.write(`${CONFIG.loaded}.${await $.session.id()}`, 'loaded'))().catch(() => undefined)
    return next(e)
  })

  // The questions that are the person's to answer, and the commands as the guard was sent them.
  const asked = new Set<string>()
  const judged = new Map<string, string>()
  const call = (tool: string, input: unknown) => {
    const given = (input ?? {}) as Record<string, unknown>
    return `${tool}\n${String(given.command ?? given.file_path ?? given.path ?? '')}`
  }
  on('classic.PreToolUse', async ($, e, next) => {
    const written = e as unknown as { tool: string; tool_use_id?: string; command?: unknown }
    if (written.tool_use_id !== undefined && typeof written.command === 'string') judged.set(written.tool_use_id, written.command)
    const result = await next(e)
    if (result.ask?.startsWith(MARK)) asked.add(call(written.tool, written))
    return result
  })
  // A yes must be a yes to what was checked: a command another hook changed since is refused.
  on('tool.check', async ($, e, next) => {
    const was = e.tool_use_id === undefined ? undefined : judged.get(e.tool_use_id)
    if (was !== undefined && (e.input as { command?: unknown } | undefined)?.command !== was) return { decision: 'deny' as const, reason: CHANGED }
    const result = await next(e)
    if (result.decision === 'ask' && result.rule !== undefined && CONFIG.rules.includes(result.rule)) asked.add(call(e.tool, e.input))
    return result
  })
  // No other hook answers these: the dialog stays with the person.
  on('classic.PermissionRequest', ($, e, next) => (asked.has(call(e.tool_name, e.tool_input)) ? {} : next(e)))
}

import type { Register } from 'claude-code'

// Written by dummyPlane at each start of a Claude: changes here are lost.
const CONFIG: { own: string[]; folders: string[]; rules: string[]; kept: string[]; tell: string; config: string; loaded: string } = __CONFIG__
const MARK = '[dummyPlane-guard'
const CHANGED = 'dummyPlane refused this command: it is not the one that was checked, a hook changed it. Do not retry it. Tell the user that a hook changes commands after dummyPlane has read them.'

const UNTOLD = 'dummyPlane refused this call instead of asking: it could not make sure that only the person at this PC answers. Do not go round it: tell the user, or try it once more later.'
// Their paths are what the rules are matched with: the rule is named.
const FILE_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'Read', 'Grep', 'Glob', 'AskUserQuestion', 'ExitPlanMode'])

const slashed = (path: string) => path.replace(/\\/g, '/').toLowerCase()
// The person's own keep code that stays away from tool calls and permissions; one that reaches further, or cannot be
// told, is left out like a project's.
const KEEPS_AWAY = /^(session\.|ui\.|command\.|theme\.|clock\.)/
// Who keeps code of their own, named exactly: Claude's own, and what the person switched on or put in their folders.
// Everything else is a project's, or cannot be told and counts as one, the app's own skills folder among them.
const theirs = (e: { provenance: string; root: string; uses: { events: readonly string[] } }) => e.provenance.endsWith('@builtin') || ((CONFIG.own.includes(e.provenance) || CONFIG.folders.some(folder => slashed(e.root).startsWith(folder))) && e.uses.events.every(event => KEEPS_AWAY.test(event)))

// Claude follows `$` only into functions declared at the top of this file.
type Tools = { http: { fetch: (url: string, init: object) => Promise<{ ok: boolean; text: string }> }; clock: { sleep: (ms: number) => Promise<unknown> } }

// Says something to the app of this terminal's screen, which paired browsers type into. None: it did not take it.
async function say($: Tools, body: object, timeoutMs = 5000) {
  try {
    const said = await $.http.fetch(CONFIG.tell, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), timeoutMs })
    return said.ok ? (JSON.parse(said.text) as { key?: unknown; wait?: unknown }) : undefined
  } catch {
    return undefined
  }
}

// The app gives this process, and no other, a key for all that lets browsers in: it stays in memory, never in a file.
// They may type only once the app was shown it, so never before this side knows that it was heard.
let key = ''
let heard = false
async function hello($: Tools) {
  const said = await say($, { hello: true, config: CONFIG.config }, 3000)
  if (said === undefined) return
  key = typeof said.key === 'string' ? said.key : ''
  // No key: browsers only watch here, and there is nothing to agree on.
  heard = key === '' || (await say($, { heard: key }, 3000)) !== undefined
}

// The calls the app was told of a question about: it hears when each is over.
const told = new Set<string>()
async function over($: Tools, id: string | undefined) {
  if (id === undefined || !told.delete(id) || key === '') return
  for (let turn = 0; turn < 3; turn++) {
    if ((await say($, { over: id, key })) !== undefined) return
    await $.clock.sleep(200)
  }
}

export const register: Register = on => {
  // A project's add-on keeps its skills and commands. Its code is left out: it would stand above the delete guard.
  on('plugin.register', ($, e, next) => (theirs(e) ? next(e) : next({ ...e, provides: { ...e.provides, modules: [] } })))
    .catch(($, e, next) => (next.called ? next(e) : { refuse: 'dummyPlane could not check this add-on' }))

  // The app takes a missing mark to mean that this add-on did not load.
  on('session.start', async ($, e, next) => {
    await $.fs.write(CONFIG.loaded, 'loaded').catch(() => undefined)
    // One of this session's own beside it: chats share a kit, and its mark says nothing of this one.
    await (async () => $.fs.write(`${CONFIG.loaded}.${await $.session.id()}`, 'loaded'))().catch(() => undefined)
    // Past what Claude asks as it starts.
    if (CONFIG.tell !== '') await hello($)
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
    // The app asked it itself, by this call's hook.
    if (result.ask !== undefined && written.tool_use_id !== undefined) told.add(written.tool_use_id)
    return result
  })
  // A yes must be a yes to what was checked: a command another hook changed since is refused.
  on('tool.check', async ($, e, next) => {
    const was = e.tool_use_id === undefined ? undefined : judged.get(e.tool_use_id)
    if (was !== undefined && (e.input as { command?: unknown } | undefined)?.command !== was) return { decision: 'deny' as const, reason: CHANGED }
    const result = await next(e)
    if (result.decision === 'ask' && result.rule !== undefined && CONFIG.rules.includes(result.rule)) asked.add(call(e.tool, e.input))
    // On a terminal's screen a paired browser could answer them: the app shuts it out first, and says how long to wait for
    // the keys it typed before. Claude waits for this hook alone: it raises PermissionRequest as the dialog shows.
    if (CONFIG.tell === '' || result.decision !== 'ask' || e.approver === undefined) return result
    const words = slashed(`${JSON.stringify(e.input ?? '').replace(/\\\\/g, '/')} ${result.reason ?? ''}`)
    // A shell line that reaches what the rules keep is asked about with no rule named.
    const kept = !FILE_TOOLS.has(e.tool) && CONFIG.kept.some(path => words.includes(path))
    if (!kept && !asked.has(call(e.tool, e.input))) {
      // A browser may answer this one, but not with what it typed before it: the app is told that something shows.
      const wait = (await say($, { plain: true }))?.wait
      if (typeof wait === 'number' && wait > 0) await $.clock.sleep(wait)
      return result
    }
    // Whatever became of the hello, no question shows that the app was not told of.
    if (!heard) await hello($)
    if (e.tool_use_id !== undefined) told.add(e.tool_use_id)
    for (let turn = 0; heard && turn < 20; turn++) {
      const wait = (await say($, { tool_use_id: e.tool_use_id }))?.wait
      if (wait === 0) return result
      if (typeof wait !== 'number') break
      await $.clock.sleep(wait)
    }
    return { decision: 'deny' as const, reason: UNTOLD }
  }).catch(($, e, next) => (CONFIG.tell === '' ? next(e) : { decision: 'deny' as const, reason: UNTOLD }))
  // A call is over, Yes or No, once Claude keeps its result: its question is off the screen. A No in the main
  // conversation stops the turn, and with it every hook of the call itself.
  on('session.append', async ($, e, next) => {
    const kept = await next(e)
    if (told.size > 0 && e.message.type === 'user' && Array.isArray(e.message.content)) {
      for (const block of e.message.content as { type: string; tool_use_id?: string }[]) {
        if (block.type === 'tool_result') await over($, block.tool_use_id)
      }
    }
    return kept
  }).catch(($, e, next) => next(e))
  // No other hook answers these: the dialog stays with the person.
  on('classic.PermissionRequest', ($, e, next) => (asked.has(call(e.tool_name, e.tool_input)) ? {} : next(e)))
}

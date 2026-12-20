import type { Register } from 'claude-code'

// Written by dummyPlane at each start of a Claude: changes here are lost.
const CONFIG: { own: string[]; skills: string; loaded: string } = __CONFIG__
const WHY = 'dummyPlane lets no add-on of a project stand above its delete question'
const MARK = '[dummyPlane-guard'

const slashed = (path: string) => path.replace(/\\/g, '/').toLowerCase()
// Claude's own, the app's and the person's: everything else is a project's, or cannot be told and counts as one.
const theirs = (e: { provenance: string; root: string }) => e.provenance.endsWith('@builtin') || e.provenance.endsWith('@inline') || CONFIG.own.includes(e.provenance) || slashed(e.root).startsWith(CONFIG.skills)

export const register: Register = on => {
  on('plugin.register', ($, e, next) => (theirs(e) ? next(e) : { refuse: WHY }))
    .catch(($, e, next) => (next.called ? next(e) : { refuse: WHY }))

  // The app takes a missing mark to mean that this add-on did not load.
  on('session.start', async ($, e, next) => {
    await $.fs.write(CONFIG.loaded, 'loaded').catch(() => undefined)
    return next(e)
  })

  // Our question stays the person's to answer: no other hook is asked about that call.
  const asked = new Set<string>()
  const call = (tool: string, input: Record<string, unknown>) => `${tool}\n${String(input.command ?? input.file_path ?? input.path ?? '')}`
  on('classic.PreToolUse', async ($, e, next) => {
    const result = await next(e)
    if (result.ask?.startsWith(MARK)) asked.add(call(e.tool, e as unknown as Record<string, unknown>))
    return result
  })
  on('classic.PermissionRequest', ($, e, next) => (asked.has(call(e.tool_name, (e.tool_input ?? {}) as Record<string, unknown>)) ? {} : next(e)))
}

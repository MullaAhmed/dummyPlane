import type { Register } from 'claude-code'

// Written by dummyPlane at each start of a Claude: changes here are lost.
const CONFIG: { own: string[]; skills: string; loaded: string } = __CONFIG__

const slashed = (path: string) => path.replace(/\\/g, '/').toLowerCase()
// Claude's own, the app's and the person's go on. Everything else is a project's, or cannot be told and counts as one.
const theirs = (e: { provenance: string; root: string }) => e.provenance.endsWith('@builtin') || e.provenance.endsWith('@inline') || CONFIG.own.includes(e.provenance) || slashed(e.root).startsWith(CONFIG.skills)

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
}

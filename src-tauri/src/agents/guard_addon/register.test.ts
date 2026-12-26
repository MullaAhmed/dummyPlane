import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The add-on as Claude runs it, with stand-ins for Claude's side and for the app: which questions show, and what the app
// was told by then, whatever is lost or late.

type Next = ((e: unknown) => Promise<unknown>) & { called?: boolean }
type Hook = (tools: unknown, e: Record<string, unknown>, next: Next) => Promise<Record<string, unknown>>
type Word = Record<string, unknown>

const CONFIG = { own: [], folders: [], rules: ['Bash(kept)'], kept: ['/.claude'], tell: 'http://app/question/n1', config: 'c:/config', loaded: 'c:/loaded' }

let hooks: Record<string, Hook>
let caught: Record<string, Hook>
let said: Word[]
/** What the app answers; undefined when it does not. */
let app: (word: Word) => object | undefined
let sleep: (ms: number) => Promise<void>

const tools = {
  fs: { write: async () => undefined },
  session: { id: async () => 's1' },
  clock: { sleep: (ms: number) => sleep(ms) },
  http: {
    fetch: async (_url: string, init: { body: string }) => {
      const word = JSON.parse(init.body) as Word
      said.push(word)
      const answer = app(word)
      if (answer === undefined) throw new Error('timed out')
      return { ok: true, text: JSON.stringify(answer) }
    },
  },
}

const listening = (word: Word): object => ('hello' in word ? { key: 'k1' } : 'heard' in word || 'over' in word ? {} : { wait: 0 })
const load = async (tell = CONFIG.tell) => {
  vi.stubGlobal('__CONFIG__', { ...CONFIG, tell })
  vi.resetModules()
  const { register } = await import('./register')
  register(((name: string, hook: Hook) => {
    hooks[name] = hook
    return { catch: (instead: Hook) => (caught[name] = instead) }
  }) as never)
}
const starts = () => hooks['session.start'](tools, {}, async () => undefined)
const asks = { decision: 'ask' }
/** Claude decides on a call of `command`: whether its question shows. */
const checks = (command: string, id = 't1') => hooks['tool.check'](tools, { tool: 'Bash', input: { command }, tool_use_id: id, approver: 'person' }, async () => asks)
/** Claude keeps a row of the conversation. */
const stores = (content: unknown, type = 'user') => hooks['session.append'](tools, { message: { type, content } }, async () => ({ stored: true }))
const kept = 'echo x > c:/users/me/.claude/settings.json'

beforeEach(() => {
  hooks = {}
  caught = {}
  said = []
  app = listening
  sleep = async () => undefined
})
afterEach(() => vi.unstubAllGlobals())

describe('the hello', () => {
  it('shows the key it was given, and says all else with it', async () => {
    await load()
    await starts()
    expect(said).toEqual([{ hello: true, config: 'c:/config' }, { heard: 'k1' }])
    expect(await checks(kept)).toEqual(asks)
    expect(said.slice(2)).toEqual([{ tool_use_id: 't1' }])
  })

  it('is said again before a question when either word was lost', async () => {
    for (const lost of ['hello', 'heard']) {
      said = []
      await load()
      app = word => (lost in word ? undefined : listening(word))
      await starts()
      app = listening
      said = []
      expect(await checks(kept)).toEqual(asks)
      expect(said).toEqual([{ hello: true, config: 'c:/config' }, { heard: 'k1' }, { tool_use_id: 't1' }])
    }
  })

  it('without a key leaves browsers to watch, and the person their question', async () => {
    await load()
    app = word => ('hello' in word ? { key: null } : listening(word))
    await starts()
    expect(await checks(kept)).toEqual(asks)
    expect(said.at(-1)).toEqual({ tool_use_id: 't1' })
  })
})

describe('a question of the person’s', () => {
  it('is refused when the app cannot be told, at whichever word', async () => {
    for (const lost of ['hello', 'heard', 'tool_use_id']) {
      await load()
      app = word => (lost in word ? undefined : listening(word))
      await starts()
      expect(await checks(kept), lost).toMatchObject({ decision: 'deny' })
    }
  })

  it('waits for as long as the app says, and is refused when that never ends', async () => {
    await load()
    await starts()
    const slept: number[] = []
    sleep = async ms => void slept.push(ms)
    const waits = [900, 250, 0]
    app = word => ('tool_use_id' in word ? { wait: waits.shift() } : listening(word))
    expect(await checks(kept)).toEqual(asks)
    expect(slept).toEqual([900, 250])
    app = word => ('tool_use_id' in word ? { wait: 5 } : listening(word))
    expect(await checks(kept)).toMatchObject({ decision: 'deny' })
  })

  it('is refused when the hook itself fails: Claude would show it untold', async () => {
    await load()
    const next = Object.assign(async () => asks, { called: true })
    expect(await caught['tool.check'](tools, {}, next)).toMatchObject({ decision: 'deny' })
    await load('')
    expect(await caught['tool.check'](tools, {}, next)).toEqual(asks)
  })

  it('is over once Claude keeps the call’s result, and by nothing else', async () => {
    await load()
    await starts()
    await checks(kept)
    said = []
    await stores([{ type: 'tool_result', tool_use_id: 't2' }])
    await stores([{ type: 'text', text: 't1' }, { type: 'tool_use', id: 't1' }])
    await stores([{ type: 'tool_result', tool_use_id: 't1' }], 'assistant')
    await stores('{"type":"tool_result","tool_use_id":"t1"}')
    expect(said).toEqual([])
    const row = await stores([{ type: 'tool_result', tool_use_id: 't1' }])
    expect(said).toEqual([{ over: 't1', key: 'k1' }])
    expect(row).toEqual({ stored: true })
    // Once is enough.
    await stores([{ type: 'tool_result', tool_use_id: 't1' }])
    expect(said).toHaveLength(1)
  })

  it('asked by the app’s own hook is over with its call too', async () => {
    await load()
    await starts()
    await hooks['classic.PreToolUse'](tools, { tool: 'Bash', command: 'rm -rf x', tool_use_id: 't1' }, async () => ({ ask: '[dummyPlane-guard] deletes' }))
    await stores([{ type: 'tool_result', tool_use_id: 't1' }])
    expect(said.at(-1)).toEqual({ over: 't1', key: 'k1' })
  })

  it('has its end said again when that was lost', async () => {
    await load()
    await starts()
    let lost = 2
    app = word => ('over' in word && lost-- > 0 ? undefined : listening(word))
    await checks(kept)
    await stores([{ type: 'tool_result', tool_use_id: 't1' }])
    expect(said.filter(word => 'over' in word)).toHaveLength(3)
  })
})

it('an ordinary question is told of, held back once, and shown whatever the app says', async () => {
  await load()
  await starts()
  const slept: number[] = []
  sleep = async ms => void slept.push(ms)
  app = word => ('plain' in word ? { wait: 700 } : listening(word))
  expect(await checks('node a.js')).toEqual(asks)
  expect(said.at(-1)).toEqual({ plain: true })
  expect(slept).toEqual([700])
  app = () => undefined
  expect(await checks('node a.js')).toEqual(asks)
})

it('a chat tells of nothing', async () => {
  await load('')
  await starts()
  expect(await checks(kept)).toEqual(asks)
  await stores([{ type: 'tool_result', tool_use_id: 't1' }])
  expect(said).toEqual([])
})

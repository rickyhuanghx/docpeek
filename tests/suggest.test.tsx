import { expect, mock, test } from 'claude-code/testing'

import { picksOf, question, together } from '../hooks/suggest'

// Words that describe a file and are nowhere in one: Claude is asked, and the person chooses.

const file = (name: string, folder: string) => ({
  path: `${folder}${name}`, name, folder, kind: 'word' as const, age: '1 day ago', mtime: 1, size: '9 KB', day: 'Sun 27 Dec 2026',
})
const POOL = [file('Harbour draft v2.docx', '/work/'), file('smith-2019-tides.docx', '/work/sources/'), file('Tide notes.docx', '/work/')]
const TODAY = 'Monday 28 December 2026, 09:00'
const USAGE = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const said = (text: string) => ({ isAnswered: true as const, text, usage: USAGE, model: 'haiku' })
const picks = (...all: [number, string][]) => JSON.stringify({ picks: all.map(([n, why]) => ({ n, why })) })

test('an answer names files by their numbers, and only those on the list count', () => {
  expect(picksOf(picks([3, 'notes on tides.'], [1, 'a  draft\nof it']), POOL)?.map(one => [one.name, one.why])).toEqual([['Tide notes.docx', 'notes on tides'], ['Harbour draft v2.docx', 'a draft of it']])
  expect(picksOf(picks([0, 'x'], [4, 'x'], [-1, 'x'], [1.5, 'x'], [2, 'x'], [2, 'again']), POOL)?.map(one => one.name)).toEqual(['smith-2019-tides.docx'])
  expect(picksOf('```json\n' + picks([1, 'x']) + '\n```', POOL)?.length).toBe(1)
  expect(picksOf('{"picks":[]}', POOL)).toEqual([])
  for (const bad of ['', 'I cannot tell.', '{"picks":3}', '{"picks":[{"n":1', 'null', '[]']) expect(picksOf(bad, POOL)).toBeNull()
  expect(picksOf('{"picks":[null,{"n":"1"},{"n":1}]}', POOL)?.map(one => one.why)).toEqual([''])
})

test('the question holds names, folders and days, and no path is asked for', () => {
  const asked = question('my "newest" paper', POOL, TODAY)
  expect(asked).toContain('1. Sun 27 Dec 2026 (1 day ago) | /work/ | Harbour draft v2.docx')
  expect(asked).toContain('What they typed: "my \\"newest\\" paper"')
  expect(asked).toContain('Today is Monday 28 December 2026')
})

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
type On = Parameters<Body>[1]
const PANE = {
  plugin: 'docpeek', component: 'Pane', requestId: 'peek', surface: 'terminal',
  props: { title: 'Peek', placement: 'aside', bodyColumns: 90, bodyRows: 40, scroll: { offset: 0, bodyRows: 40 } },
} as const

/** Stands for the engine, the file reader and the model. */
function world(on: On, answer: () => unknown, inside: object[] = [], kept: Record<string, unknown> = {}) {
  const ran: string[] = []
  const asked: string[] = []
  const clock = mock.clock(on)
  mock.store(on, kept)
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.focus', () => ({ value: undefined }) as never)
  on('ui.scroll', () => ({ value: undefined }) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/mod' } }))
  on('process.run', (_, e) => {
    const [what = ''] = e.argv.slice(4)
    ran.push(what)
    const out = what === 'pool' ? { files: POOL, today: TODAY } : what === 'inside' ? { files: inside, of: inside.length } : { files: [] }
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('model.complete', async (_, e) => {
    asked.push(e.prompt)
    return { value: await answer() } as never
  })
  return { ran, asked, clock }
}
const run = (args: string) => ({ command: 'peek', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 200 } }) as never

/** Opens the panel on the words and gives everything started time to finish. */
async function ask($: Parameters<Body>[0], clock: { advance: (ms: number) => Promise<unknown> }, words: string) {
  // Drawn from the start, as in the app: what is written while a panel is first being mounted here is not drawn until the next write.
  const ui = await $.ui.mount(PANE as never)
  const said = await $.command.run(run(words))
  for (let n = 0; n < 60; n++) await clock.advance(50)
  return { said, ui }
}

test('a description brings up the files Claude picks, and opens none of them', async ($, on) => {
  const { ran, asked, clock } = world(on, () => said(picks([1, 'your draft on the harbour'], [3, 'notes'])))
  const { said: line, ui } = await ask($, clock, 'my newest harbour paper')
  expect((line as { text: string }).text).toContain('Claude suggests')
  expect(asked.length).toBe(1)
  expect(asked[0]).toContain('my newest harbour paper')
  expect((await ui.find({ key: 'f0' }))?.text).toContain('Harbour draft v2')
  expect((await ui.find({ key: 'f0' }))?.text).toContain('your draft on the harbour')
  expect((await ui.find({ key: 'f1' }))?.text).toContain('Tide notes')
  expect(await ui.find({ key: 'f2' })).toBeUndefined()
  expect(ran.includes('load')).toBe(false)
  await ui.unmount()
})

test('files that have the words are shown without asking Claude; s asks for more', async ($, on) => {
  const { asked, clock } = world(on, () => said(picks([1, 'your draft'])), [{ ...POOL[2], matches: 2, said: ['the ', 'harbour paper', ' of'] }])
  const { ui } = await ask($, clock, 'harbour paper')
  expect(asked.length).toBe(0)
  expect((await ui.find({ key: 'f0' }))?.text).toContain('Tide notes')
  await ui.press({ key: 'ask' })
  for (let n = 0; n < 30; n++) await clock.advance(50)
  expect(asked.length).toBe(1)
  expect((await ui.find({ key: 'f0' }))?.text).toContain('Harbour draft v2')
  expect((await ui.find({ key: 'f1' }))?.text).toContain('Tide notes')
  expect(await ui.find({ key: 'ask' })).toBeUndefined()
  await ui.unmount()
})

test('with suggestions off no list of names is sent, whatever is typed or pressed', async ($, on) => {
  const { asked, clock } = world(on, () => said(picks([1, 'your draft'])), [], { isAskOff: true })
  const { said: line, ui } = await ask($, clock, 'my newest harbour paper')
  expect((line as { text: string }).text).not.toContain('Claude')
  expect(await ui.find({ text: /Claude is not asked/ } as never)).toBeDefined()
  await ui.press({ key: 'ask' })
  for (let n = 0; n < 30; n++) await clock.advance(50)
  expect(asked).toEqual([])
  expect(((await $.command.run(run('suggestions on'))) as { text: string }).text).toContain('sends file names')
  await ui.unmount()
})

for (const named of ['clients/private matter.pdf', 'private matter.docx', '~/private/matter', '/work/none of these.pdf']) {
  test(`${named} names a file, so nothing is sent where it is not there`, async ($, on) => {
    const { asked, clock } = world(on, () => said(picks([1, 'your draft'])))
    const { said: line, ui } = await ask($, clock, named)
    expect((line as { text: string }).text).not.toContain('Claude')
    expect((line as { isTextDisplayOnly?: boolean }).isTextDisplayOnly).toBe(true)
    expect(asked).toEqual([])
    await ui.unmount()
  })
}

test('Claude is told of 220 files at most, those named in the chat first', () => {
  const many = Array.from({ length: 220 }, (_, n) => ({ ...file(`Paper ${n}.docx`, '/work/'), mtime: 1000 - n }))
  const all = together(many, Array.from({ length: 12 }, (_, n) => ({ ...file(`Said ${n}.pdf`, '/work/'), mtime: 1 })))
  expect(all.length).toBe(220)
  expect(all.filter(one => one.name.startsWith('Said')).length).toBe(12)
})

for (const [what, answer, line] of [
  ['no answer', () => ({ isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: USAGE }), 'Claude could not be asked just now'],
  ['a refused request', () => { throw new Error('model is not allowed') }, 'Claude could not be asked just now'],
  ['an answer that is no list', () => said('I am not sure.'), 'Claude could not be asked just now'],
  ['an empty list', () => said('{"picks":[]}'), 'Claude found none that fits'],
] as const) {
  test(`${what} leaves a line that says so`, async ($, on) => {
    const { clock } = world(on, answer)
    const { ui } = await ask($, clock, 'my newest harbour paper')
    expect(await ui.find({ text: new RegExp(line) } as never)).toBeDefined()
    expect(await ui.find({ key: 'f0' })).toBeUndefined()
    await ui.unmount()
  })
}

test('an answer that comes after another list was asked for changes nothing', async ($, on) => {
  let give: (value: unknown) => void = () => undefined
  const { clock } = world(on, () => new Promise(done => { give = done }))
  const { ui } = await ask($, clock, 'my newest harbour paper')
  expect(await ui.find({ text: /Asking Claude/ } as never)).toBeDefined()
  await ui.press({ key: 'all' })
  give(said(picks([1, 'your draft'])))
  for (let n = 0; n < 30; n++) await clock.advance(50)
  expect(await ui.find({ text: /Recent files/ } as never)).toBeDefined()
  expect(await ui.find({ text: /Claude suggests/ } as never)).toBeUndefined()
  await ui.unmount()
})

test('closing the panel ends the question, and its answer is not there next time', async ($, on) => {
  let give: (value: unknown) => void = () => undefined
  const { clock, asked } = world(on, () => new Promise(done => { give = done }))
  const { ui } = await ask($, clock, 'my newest harbour paper')
  expect(asked.length).toBe(1)
  await ui.press({ key: 'close' })
  give(said(picks([1, 'your draft'])))
  for (let n = 0; n < 30; n++) await clock.advance(50)
  expect(await ui.find({ text: /Asking Claude/ } as never)).toBeUndefined()
  expect(await ui.find({ text: /Claude suggests/ } as never)).toBeUndefined()
  await ui.unmount()
})

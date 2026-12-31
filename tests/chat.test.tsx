import { expect, mock, test } from 'claude-code/testing'

import { type ChatFile, meantBy, naming, pointing } from '../hooks/chat'
import { picksOf, question, together } from '../hooks/suggest'

// Words that point at the chat: "the paper you just showed me" is the file Claude named, not words to look for.

const file = (name: string, turn: number, kind: ChatFile['kind'] = 'word', mtime = 5): ChatFile =>
  ({ path: `/work/${name}`, name, folder: '/work/', kind, age: '1 day ago', mtime, size: '9 KB', day: 'Sun 27 Dec 2026', turn })
const PAPER = file('harbour-draft-v6.docx', 0)
const OLDER = file('harbour-draft-v5.docx', 1)
const COSTS = file('Costs 2026.xlsx', 1, 'sheets')

test('words that only point, words that point and say more, and words that do not', () => {
  for (const only of ['into the paper you just showed me', 'the paper u just showed me', 'that one', 'it', 'this file', 'into that paper', 'the file above', "the draft you've given me",
    'the pdf you found', 'the document Claude just mentioned', 'the paper we just discussed', 'the last file you sent me', 'the paper you have just shown me', 'the one from this chat', 'the paper just shown', 'the one from just now', 'the file you were talking about', 'the thing you just gave me']) expect([only, pointing(only)?.rest]).toEqual([only, []])
  expect(pointing('the harbour paper you just showed me')?.rest).toEqual(['harbour'])
  expect(pointing('the paper you just showed me')?.isClaude).toBe(true)
  expect(pointing('that paper')?.isClaude).toBe(false)
  for (const not of ['into my newest philosophy paper', 'budget', 'the essay that won the prize', 'paper', 'my latest draft', 'timetable this week', 'what we owe to each other', 'above average scores', 'the report I just made', 'the invoice someone just sent', 'the file I downloaded just now', 'the file I made just now', 'the draft I just finished', 'that file I sent', 'thesis you'])
    expect([not, pointing(not)]).toEqual([not, null])
})

test('the one meant is the last named that fits; otherwise there is a list', () => {
  const all = [PAPER, OLDER, COSTS]
  expect(meantBy('the paper you just showed me', { isClaude: true, rest: [] }, all).one?.name).toBe(PAPER.name)
  expect(meantBy('the spreadsheet you showed me', { isClaude: true, rest: [] }, all).one?.name).toBe(COSTS.name)
  expect(meantBy('the harbour one you showed me', { isClaude: true, rest: ['harbour'] }, all).one?.name).toBe(PAPER.name)
  const two = meantBy('the paper you just showed me', { isClaude: true, rest: [] }, [PAPER, { ...OLDER, turn: 0 }, COSTS])
  expect([two.one, two.isOpen, two.files.length]).toEqual([null, false, 3])
  expect(meantBy('the tides paper you just showed me', { isClaude: true, rest: ['tides'] }, all).one?.name).toBe(PAPER.name)
  expect(meantBy('the tides paper you just showed me', { isClaude: true, rest: ['tides'] }, [PAPER, { ...OLDER, turn: 0 }]).isOpen).toBe(true)
  expect(meantBy('the tides paper you showed me', { isClaude: true, rest: ['tides'] }, all).isOpen).toBe(true)
  expect(meantBy('the tides paper we just discussed', { isClaude: false, rest: ['tides'] }, all).isOpen).toBe(true)
  const none = meantBy('the slides you showed me', { isClaude: true, rest: [] }, all)
  expect([none.one, none.isOpen, none.files.length]).toEqual([null, true, 3])
})

test('only lines that name a file are looked at, and not what the engine adds', () => {
  expect(naming(['Saved.\nIt is /a/b.pdf now.\nBye', 'no file', '<system-reminder>see /x/y.docx</system-reminder>'])).toEqual(['It is /a/b.pdf now.'])
})

test('Claude is told which files the chat has named, and nothing else of the chat', () => {
  const other = { ...file('tides.docx', 0, 'word', 9), turn: undefined }
  const list = together([other, { ...PAPER, turn: undefined }], [PAPER, OLDER])
  expect(list.map(one => one.name)).toEqual(['tides.docx', PAPER.name, OLDER.name])
  const asked = question('the good one', list, 'today')
  expect(asked).toContain('/work/ | tides.docx\n')
  expect(asked).toContain('harbour-draft-v6.docx | named in the chat, last')
  expect(asked).toContain('harbour-draft-v5.docx | named in the chat, earlier')
  expect(picksOf('{"picks":[{"n":2,"why":"x"}]}', list)?.[0]).toEqual({ path: PAPER.path, name: PAPER.name, folder: '/work/', kind: 'word', age: '1 day ago', mtime: 5, size: '9 KB', why: 'x' })
})

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
const PANE = {
  plugin: 'docpeek', component: 'Pane', requestId: 'peek', surface: 'terminal',
  props: { title: 'Peek', placement: 'aside', bodyColumns: 90, bodyRows: 40, scroll: { offset: 0, bodyRows: 40 } },
} as const
const USAGE = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }

/** Stands for the engine and the file reader: `named` is what the reader finds in the chat's messages. */
function world(on: Parameters<Body>[1], named: ChatFile[], messages: object[] | null = [{ role: 'assistant', text: 'It is `/work/harbour-draft-v6.docx`.', toolUses: [] }]) {
  const ran: string[][] = []
  const asked: string[] = []
  const clock = mock.clock(on)
  mock.store(on, {})
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.focus', () => ({ value: undefined }) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.messages', () => ({ value: messages ?? { deny: 'gone' } }) as never)
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/mod' } }))
  on('process.run', (_, e) => {
    const [what = '', ...rest] = e.argv.slice(4)
    ran.push([what, ...rest])
    const out = what === 'chat' || what === 'paths' ? { files: named } : what === 'pool' ? { files: [file('tides.docx', 0, 'word', 9)].map(({ turn: _, ...one }) => one), today: 'today' }
      : what === 'load' ? { ...named.find(one => one.path === rest[0]), unit: 'section', total: 1, from: 1, to: 1, blocks: [{ u: 1, k: 0, kind: 'p', text: 'Opening words', spans: [{ t: 'Opening words' }], notes: [], mark: null, level: 0, indent: 0, cell: null }], outline: [], facts: '', noted: 0, warn: null, stamp: 's' } : { files: [] }
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('model.complete', (_, e) => {
    asked.push(e.prompt)
    return { value: { isAnswered: true, text: '{"picks":[{"n":2,"why":"the one shown"}]}', usage: USAGE, model: 'haiku' } } as never
  })
  return { ran, asked, clock }
}
const run = (args: string) => ({ command: 'peek', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 200 } }) as never
async function ask($: Parameters<Body>[0], clock: { advance: (ms: number) => Promise<unknown> }, words: string) {
  const ui = await $.ui.mount(PANE as never)
  const said = (await $.command.run(run(words))) as { text: string }
  for (let n = 0; n < 40; n++) await clock.advance(50)
  return { said: said.text, ui }
}

test('the paper you just showed me opens, with nothing searched and nobody asked', async ($, on) => {
  const { ran, asked, clock } = world(on, [PAPER, OLDER])
  const { said, ui } = await ask($, clock, 'into the paper you just showed me')
  expect(said).toContain('Peek opened harbour-draft-v6.docx')
  expect(ran.some(([what, path]) => what === 'load' && path === PAPER.path)).toBe(true)
  expect(ran.some(([what]) => what === 'find' || what === 'inside' || what === 'pool')).toBe(false)
  expect(asked.length).toBe(0)
  expect(await ui.find({ text: /Opening words/ } as never)).toBeDefined()
  await ui.unmount()
})

test('it opens too where the messages are gone and only the last answer is remembered', async ($, on) => {
  const { clock } = world(on, [PAPER], null)
  await $.turn.complete({ durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', answer: 'It is /work/harbour-draft-v6.docx' } as never)
  for (let n = 0; n < 10; n++) await clock.advance(50)
  expect((await ask($, clock, 'that paper')).said).toContain('Peek opened harbour-draft-v6.docx')
})

test('of several the person chooses, and none is opened', async ($, on) => {
  const { ran, asked, clock } = world(on, [PAPER, { ...OLDER, turn: 0 }])
  const { said, ui } = await ask($, clock, 'the paper you just showed me')
  expect(said).toContain('Choose one')
  expect(await ui.find({ text: /Named in this chat/ } as never)).toBeDefined()
  expect((await ui.find({ key: 'f0' }))?.text).toContain('harbour-draft-v6')
  expect((await ui.find({ key: 'f1' }))?.text).toContain('harbour-draft-v5')
  expect(ran.some(([what]) => what === 'load')).toBe(false)
  expect(asked.length).toBe(0)
  await ui.unmount()
})

test('where none of them has the words Claude is asked, told of the chat, and its pick is not listed twice', async ($, on) => {
  const { asked, clock } = world(on, [PAPER, OLDER])
  const { ui } = await ask($, clock, 'the tides thing you showed me')
  expect(asked.length).toBe(1)
  expect(asked[0]).toContain('named in the chat, last')
  expect((await ui.find({ key: 'f0' }))?.text).toContain('the one shown')
  expect((await ui.find({ key: 'f1' }))?.text).toContain('harbour-draft-v5')
  expect(await ui.find({ key: 'f2' })).toBeUndefined()
  await ui.unmount()
})

test('with nothing named in the chat the words are looked for as before', async ($, on) => {
  const { ran, clock } = world(on, [], [])
  const { said } = await ask($, clock, 'the paper you just showed me')
  expect(said).toContain('No file is called that')
  expect(ran.some(([what]) => what === 'find')).toBe(true)
})

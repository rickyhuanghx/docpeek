import { expect, mock, test } from 'claude-code/testing'

import { keeper, naming } from '../hooks/changes'
import type { Words } from '../hooks/changes'
import { arrange, broken, changeAt, edited, keyOfChange } from '../hooks/text'
import type { Block, Change, Doc } from '../types'

// What changed in a Word file: which earlier version it is told by, how the marks take their rows, and what is offered above the prompt.

const block = (u: number, k: number, text: string, more: Partial<Block> = {}): Block =>
  ({ u, k, kind: 'p', text, spans: [{ t: text }], notes: [], mark: null, level: 0, indent: 0, cell: null, ...more })
const doc = (blocks: Block[]) => ({ unit: 'section', blocks }) as unknown as Doc
const file = (name: string, kind = 'word') => ({ path: `/work/${name}`, name, folder: '/work', kind, age: 'just now', mtime: 1, size: '9 KB' }) as const
const words = (name: string, stamp: string, ...texts: string[]) => ({ ...file(name), stamp, texts }) as Words

test('words that went stand where they stood, and never run into the new ones', () => {
  const pieces = [{ t: 'Newton ' }, { t: 'saw that', b: 1 }, { t: ' the pull' }]
  expect(edited(pieces, [[0, 'Newton '], [-1, 'knew'], [1, 'saw that'], [0, ' the pull']])).toEqual(
    [{ t: 'Newton ' }, { t: 'knew', edit: -1 }, { t: ' ' }, { t: 'saw that', b: 1, edit: 1 }, { t: ' the pull' }])
  expect(edited(pieces, undefined)).toEqual(pieces)
  // A change may start in the middle of something bold.
  expect(edited([{ t: 'one two', b: 1 }], [[0, 'one '], [1, 'two']])).toEqual([{ t: 'one ', b: 1 }, { t: 'two', b: 1, edit: 1 }])
})

test('marks take the rows that are drawn for them, and none when they are hidden', () => {
  const LONG = 'The harbour sensors report every ten minutes, and the log keeps each reading with the hour it was taken.'
  const blocks = [
    block(1, 0, 'First', { above: { gone: ['Before it', LONG], more: 0 } }),
    block(1, 1, 'new words', { diff: [[-1, LONG], [1, 'new'], [0, ' words']], cut: { gone: [LONG], more: 4 } }),
    block(2, 0, 'Last'),
  ]
  const height = (text: string) => broken(text, 40).length
  const made = arrange(doc(blocks), 40, false, 2, true)
  let top = 3
  const want: [string, number, number][] = []
  const put = (key: string, text: string, gap = 1) => { top += want.length ? gap : 0; want.push([key, top, height(text)]); top += height(text) }
  put('y1-0-0', 'Before it'); put('y1-0-1', LONG); put('b1-0', 'First')
  put('b1-1', `${LONG}new words`); put('x1-1-0', LONG); put('x1-1-1', 'and 4 more paragraphs taken out'); put('b2-0', 'Last')
  expect(made.rows.map(row => [row.key, row.top, row.height])).toEqual(want)
  expect(arrange(doc(blocks), 40, false, 2).rows.map(row => [row.key, row.top])).toEqual([['b1-0', 3], ['b1-1', 5], ['b2-0', 7]])
})

test('what went from under a cell is drawn under its row, and moves the rows after it', () => {
  const cell = (r: number, c: number, more: Partial<Block> = {}) => block(1, 2 * r + c, `r${r}c${c}`, { cell: [0, r, c], ...more })
  const made = arrange(doc([cell(0, 0), cell(0, 1), cell(1, 0, { cut: { gone: ['Old cell'], more: 0 } }), cell(1, 1), cell(2, 0), cell(2, 1)]), 60, false, 2, true)
  // The names, the line under them, a row, what went, a row.
  expect(made.rows.map(row => [row.key, row.top])).toEqual([['b1-0', 3], ['b1-0', 3], ['b1-2', 5], ['b1-2', 5], ['x1-2-0', 6], ['b1-4', 7], ['b1-4', 7]])
  expect(made.blocks.map(one => one.kind)).toEqual(['row', 'row', 'cut', 'row'])
})

test('something marked belongs to the change that starts at it or last before it', () => {
  const all: Change[] = [{ u: 1, k: 0, in: -1 }, { u: 1, k: 0, in: 0 }, { u: 2, k: 3, in: 1 }, { u: 4, k: 0, in: 0 }]
  expect(changeAt(all, { u: 1, k: 0 }, -1)).toBe(0)
  expect(changeAt(all, { u: 1, k: 0 })).toBe(1)
  expect(changeAt(all, { u: 2, k: 3 })).toBe(1)
  expect(changeAt(all, { u: 2, k: 3 }, 1)).toBe(2)
  // The new paragraphs after what went are the same change.
  expect(changeAt(all, { u: 2, k: 5 })).toBe(2)
  expect(all.map(keyOfChange)).toEqual(['y1-0-0', 'b1-0', 'x2-3-0', 'b4-0'])
})

test('a file is told by what it was before the last round that changed it', () => {
  const kept = keeper()
  const was = () => kept.all.get('/work/a.docx')?.was?.texts ?? null
  kept.take([words('a.docx', '1', 'one')], 1, true)
  expect(was()).toBeNull()
  // Saved twice in one round: both count.
  kept.take([words('a.docx', '2', 'two')], 2, false)
  kept.take([words('a.docx', '3', 'three')], 3, false)
  expect(was()).toEqual(['one'])
  expect(kept.changed().length).toBe(1)
  kept.next()
  // Saved without a change of words, and a round that leaves it alone: the marks stay.
  kept.take([words('a.docx', '4', 'three')], 4, false)
  expect(was()).toEqual(['one'])
  expect(kept.changed().length).toBe(0)
  kept.take([words('a.docx', '5', 'four')], 5, false)
  expect(was()).toEqual(['three'])
  // Put back as it was: nothing changed. A reading that started before the last one says nothing.
  kept.take([words('a.docx', '6', 'three')], 6, false)
  expect(was()).toBeNull()
  kept.take([words('a.docx', '5', 'four')], 5, false)
  expect(kept.all.get('/work/a.docx')?.now.texts).toEqual(['three'])
})

test('only so many files are kept, and those the person asked for longest', () => {
  const kept = keeper()
  kept.take([words('mine.docx', '1', 'one')], 1, true)
  for (let n = 0; n < 20; n++) kept.take([words(`copy ${n}.docx`, '1', 'x')], n + 2, false)
  expect(kept.all.size).toBe(12)
  expect(kept.all.has('/work/mine.docx')).toBe(true)
  kept.take([words('long.docx', '1', 'x'.repeat(7_999_000))], 50, true)
  kept.take([words('long too.docx', '1', 'x'.repeat(5_000_000))], 51, true)
  expect([...kept.all.keys()]).toEqual(['/work/long too.docx'])
})

test('of a command only the lines that name a Word file or enter a folder are looked at', () => {
  expect(naming({ tool: 'Bash', command: 'cd Notes\nls -la\npython3 e.py "My draft.docx"', env: { SECRET: 'x' } })).toBe('cd Notes\npython3 e.py "My draft.docx"')
  expect(naming({ tool: 'Bash', command: 'cd Notes && ls' })).toBe('')
  expect(naming('Please fix a.docx\nand thank you')).toBe('Please fix a.docx')
  expect(naming({ content: `${'x'.repeat(50_000)}.docx` }).length).toBe(16_000)
})

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
const BAND = {
  plugin: 'docpeek', component: 'AbovePrompt', requestId: 'band', surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const
const ANSWER = { durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const
const PROMPT = { wait: false, origin: { kind: 'composer' } } as const
/** Stands for the engine, the reader and one Word file on the disk, whose words and time a test sets. */
function world(on: Parameters<Body>[1], name: string, store: Record<string, unknown> = {}) {
  const disk = { ms: 1000, texts: ['one'] }
  const asked: { what: string; input: Record<string, unknown> }[] = []
  mock.store(on, store)
  mock.clock(on)
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ ref: 'r', result: 'done', text: 'done' }) as never)
  on('fs.stat', () => ({ value: { mtimeMs: disk.ms, size: 9 } }) as never)
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/mod' } }))
  on('process.run', (_, e) => {
    const what = String(e.argv[4])
    const input = e.init?.stdin ? JSON.parse(e.init.stdin) as Record<string, unknown> : {}
    asked.push({ what, input })
    const isNamed = JSON.stringify(input).includes(name)
    const said = what === 'texts' ? { files: isNamed && !((input.have as string[] | undefined) ?? []).includes(`/work/${name}`) ? [{ ...file(name), stamp: `${disk.ms}:9`, texts: disk.texts }] : [], named: isNamed ? [`/work/${name}`] : [] }
      : what === 'paths' ? { files: isNamed ? [file(name)] : [] }
      : what === 'load' ? { ...file(name), blocks: [], changes: input.texts && JSON.stringify(input.texts) !== JSON.stringify(disk.texts) ? [{ u: 1, k: 0, in: 0 }, { u: 1, k: 2, in: 0 }] : [] }
      : what === 'app' ? { app: 'Word' } : {}
    return { value: { exitCode: 0, stdout: JSON.stringify(said), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { disk, asked, save: (...texts: string[]) => Object.assign(disk, { ms: disk.ms + 1000, texts }) }
}
const settle = async () => { for (let n = 0; n < 300; n++) await Promise.resolve() }

test('a file the prompt named and Claude changed is offered, though the answer does not name it', async ($, on) => {
  const { save } = world(on, 'p1.docx')
  await $.prompt.submit({ ...PROMPT, text: 'Shorten p1.docx' })
  await settle()
  save('two')
  await $.turn.complete({ ...ANSWER, answer: 'Done, it is shorter now.' })
  await settle()
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ key: 'peek0' }))?.text).toContain('p1.docx, 2 changes')
  await ui.unmount()
})

test('a file only a command named is read before it runs, and offered where the answer names it', async ($, on) => {
  const { save, asked } = world(on, 'c1.docx')
  await $.prompt.submit({ ...PROMPT, text: 'Shorten the draft' })
  const ran = await $.tool.call({ tool: 'Bash', command: 'unzip -p c1.docx word/document.xml', description: 'x' } as never)
  expect((ran as { text?: string }).text).toBe('done')
  await settle()
  expect(asked.filter(one => one.what === 'texts').length).toBe(1)
  save('two')
  await $.turn.complete({ ...ANSWER, answer: 'Shortened.' })
  await settle()
  const quiet = await $.ui.mount(BAND)
  expect(await quiet.find({ key: 'peek0' })).toBeUndefined()
  await quiet.unmount()
  await $.prompt.submit({ ...PROMPT, text: 'And again' })
  await settle()
  save('three')
  await $.turn.complete({ ...ANSWER, answer: 'Shortened c1.docx again.' })
  await settle()
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ key: 'peek0' }))?.text).toContain('c1.docx, 2 changes')
  await ui.unmount()
})

test('what the person changed between two prompts is not offered as a change', async ($, on) => {
  const { save } = world(on, 'b1.docx')
  await $.prompt.submit({ ...PROMPT, text: 'Look at b1.docx' })
  await settle()
  await $.turn.complete({ ...ANSWER, answer: 'Read it.' })
  await settle()
  save('typed in Word')
  await $.prompt.submit({ ...PROMPT, text: 'Thanks' })
  await settle()
  await $.turn.complete({ ...ANSWER, answer: 'You are welcome.' })
  await settle()
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ key: 'peek0' })).toBeUndefined()
  await ui.unmount()
})

test('with changes off no file is read for them, and a command still runs', async ($, on) => {
  const { asked } = world(on, 'o1.docx', { isKeepOff: true })
  await $.prompt.submit({ ...PROMPT, text: 'Shorten o1.docx' })
  const ran = await $.tool.call({ tool: 'Bash', command: 'cat o1.docx', description: 'x' } as never)
  await settle()
  expect((ran as { text?: string }).text).toBe('done')
  expect(asked).toEqual([])
})

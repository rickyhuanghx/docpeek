import { expect, mock, test } from 'claude-code/testing'

import { arrange, between, broken, cells, paper, tag, wrapped } from '../hooks/text'
import type { Block, Doc } from '../types'

// Word files and PDFs are drawn as white pages on a desk. The rows the panel counts have to be the rows that are drawn, or it would lose the place.

const block = (u: number, k: number, text: string, more: Partial<Block> = {}): Block =>
  ({ u, k, kind: 'p', text, spans: [{ t: text }], notes: [], mark: null, level: 0, indent: 0, cell: null, ...more })
const LONG = 'The harbour sensors report every ten minutes, and the log keeps each reading with the hour it was taken.'
const TEXTS = [LONG, '', ' a  b ', 'one\ntwo three', `x${'y'.repeat(50)} end`, '\u6e2f\u53e3\u4e00\u53f7\u6f6e\u6c50 and \u6e2f\u53e3', 'ends with a space ', `${'z'.repeat(20)} ${'z'.repeat(41)}`]

test('a text broken into rows has as many as are counted, none too wide, and loses no word', () => {
  for (const text of TEXTS) for (const width of [8, 13, 20, 21, 64]) {
    const lines = broken(text, width).map(([a, b]) => text.slice(a, b))
    expect([text, width, lines.length]).toEqual([text, width, wrapped(text, width)])
    expect(lines.every(line => cells(line) <= width)).toBe(true)
    expect(lines.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
  }
})

test('a row keeps what was bold in it', () => {
  const pieces = [{ t: 'one two ', b: 1 }, { t: 'three' }]
  expect(between(pieces, 4, 10)).toEqual([{ t: 'two ', b: 1 }, { t: 'th' }])
  expect(between(pieces, 13, 13)).toEqual([])
})

test('a page fits its frame, and always leaves room for words', () => {
  for (let frame = 20; frame <= 80; frame++) {
    const { desk, side, page, width } = paper(frame)
    expect(desk + page + 3).toBe(frame + 1)
    expect(width + 2 * side).toBe(page)
    expect(width >= 14).toBe(true)
  }
  expect(paper(80).width).toBe(66)
})

const doc = (unit: Doc['unit'], blocks: Block[]) => ({ unit, blocks }) as unknown as Doc
const tops = (made: ReturnType<typeof arrange>) => made.rows.map(row => [row.key, row.top])

test('the white above and under the words is counted', () => {
  // One row of desk and two of paper stand above a Word file's first line.
  expect(tops(arrange(doc('section', [block(1, 0, 'a'), block(1, 1, 'b')]), 60, false, 2))).toEqual([['b1-0', 3], ['b1-1', 5]])
  // Each page of a PDF: its name on the desk, a row of paper, the words, a row of paper, a row of desk.
  expect(tops(arrange(doc('page', [block(1, 0, 'a'), block(2, 0, 'b')]), 60, false, 1))).toEqual([['u1', 0], ['b1-0', 2], ['u2', 5], ['b2-0', 7]])
  // Slides are not on paper.
  expect(tops(arrange(doc('slide', [block(1, 0, 'a'), block(2, 0, 'b')]), 60, false))).toEqual([['u1', 0], ['b1-0', 2], ['u2', 5], ['b2-0', 7]])
})

test("a comment's tag is one word, so that its color never breaks over two rows", () => {
  const noted = block(1, 0, 'a', { notes: [{ who: 'R', text: 'x' }, { who: 'R', text: 'y' }] })
  expect(tag(noted, false).trimStart().split(' ').length).toBe(1)
  expect(tag(noted, true)).toBe('')
})

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
const pane = (bodyColumns: number) => ({
  plugin: 'docpeek', component: 'Pane', requestId: 'peek', surface: 'terminal',
  props: { title: 'Peek', placement: 'aside', bodyColumns, bodyRows: 40, scroll: { offset: 0, bodyRows: 40 } },
}) as never
const row = (name: string, kind: Doc['kind']) => ({ path: `/work/${name}`, name, folder: '/work/', kind, age: '1 day ago', mtime: 5, size: '9 KB' })

const clocks = new Map<unknown, ReturnType<typeof mock.clock>>()
async function open($: Parameters<Body>[0], on: Parameters<Body>[1], file: object, columns = 100, search?: (want: string) => Promise<object>) {
  const clock = mock.clock(on)
  clocks.set(on, clock)
  mock.store(on, {})
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.focus', () => ({ value: undefined }) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/mod' } }))
  on('process.run', async (_, e) => ({ value: { exitCode: 0, stdout: JSON.stringify(e.argv[4] === 'find' ? { files: [file], exact: true } : e.argv[4] === 'load' ? file : search && e.argv[4] === 'search' ? await search(String(e.argv[6])) : { files: [] }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  const ui = await $.ui.mount(pane(columns))
  await $.command.run({ command: 'peek', args: (file as { path: string }).path, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 200 } } as never)
  for (let n = 0; n < 40; n++) await clock.advance(50)
  return ui
}
const loaded = (name: string, kind: Doc['kind'], unit: Doc['unit'], blocks: Block[]) =>
  ({ ...row(name, kind), unit, total: Math.max(...blocks.map(b => b.u)), from: 1, to: Math.max(...blocks.map(b => b.u)), blocks, outline: [], facts: '', noted: 0, warn: null, stamp: 's' })
/** Every element of a drawing with its props, outermost first. */
function all(node: unknown, out: { type: string; props: Record<string, unknown> }[] = []) {
  if (Array.isArray(node)) node.forEach(one => all(one, out))
  else if (node && typeof node === 'object') {
    const one = node as { type?: string; props?: Record<string, unknown>; children?: unknown }
    if (one.type) out.push({ type: String(one.type), props: one.props ?? {} })
    all(one.children ?? one.props?.children, out)
  }
  return out
}
const papers = (tree: unknown) => all(tree).filter(one => one.props.backgroundColor === 'inverseText')

test('all that is loaded of a Word file is one page, with a centred line in the middle of it', async ($, on) => {
  const ui = await open($, on, loaded('a.docx', 'word', 'section', [block(1, 0, 'Opening words', { align: 'center' }), block(2, 0, LONG)]))
  const drawn = await ui.drawn()
  expect(papers(drawn).length).toBe(1)
  expect(all(drawn).filter(one => one.props.alignItems === 'center').length).toBe(1)
  expect(await ui.find({ text: /Opening words/ } as never)).toBeDefined()
  await ui.unmount()
})
test('a PDF has a page for each of its own', async ($, on) => {
  const ui = await open($, on, loaded('a.pdf', 'pdf', 'page', [block(1, 0, 'One'), block(2, 0, 'Two'), block(3, 0, 'Three')]))
  expect(papers(await ui.drawn()).length).toBe(3)
  await ui.unmount()
})
test('quick typing in the find field starts one search at a time, and the last words win', async ($, on) => {
  const under: { want: string; end: () => void }[] = []
  const started: string[] = []
  const search = (want: string) => {
    started.push(want)
    return new Promise<object>(done => under.push({ want, end: () => done({ hits: [{ n: 0, u: 1, pre: 'One ', hit: want, post: '' }], total: 1, held: 1 }) }))
  }
  const ui = await open($, on, loaded('a.pdf', 'pdf', 'page', [block(1, 0, 'One tide, two tides')]), 100, search)
  const clock = clocks.get(on)!
  await ui.press({ key: 'search' })
  const field = String(all(await ui.drawn()).find(one => one.type === 'Input')?.props.key)
  for (const text of ['ti', 'tid', 'tide', 'tides']) {
    await ui.input({ key: field, text, kind: 'change' })
    await clock.advance(300)
  }
  expect(started).toEqual(['ti'])
  under[0]!.end()
  for (let n = 0; n < 10; n++) await clock.advance(50)
  expect(started).toEqual(['ti', 'tides'])
  under[1]!.end()
  for (let n = 0; n < 10; n++) await clock.advance(50)
  expect(await ui.find({ text: /1 match/ } as never)).toBeDefined()
  await ui.unmount()
})
test('slides keep their look', async ($, on) => {
  const ui = await open($, on, loaded('a.pptx', 'slides', 'slide', [block(1, 0, 'One'), block(2, 0, 'Two')]))
  expect(papers(await ui.drawn()).length).toBe(0)
  await ui.unmount()
})
test('a file an earlier version kept, which knows no centred lines, is read again rather than shown', async ($, on) => {
  const old = { screen: 'doc', filter: 'all', doc: loaded('a.docx', 'word', 'section', [block(1, 0, 'Opening words')]) }
  on('state.get', (_, e) => ({ value: { value: (e as { key?: string }).key === 'view' ? { shape: 'view-4', value: old } : undefined, version: 1 } }) as never)
  const ui = await $.ui.mount(pane(100))
  expect(await ui.find({ text: /Opening words/ } as never)).toBeUndefined()
  expect(await ui.find({ text: /Recent files/ } as never)).toBeDefined()
  await ui.unmount()
})

import { expect, mock, test } from 'claude-code/testing'

// The line above the prompt: what Claude named in its answer, offered for a look.

const file = (name: string, kind: string) => ({ path: `/work/${name}`, name, folder: '/work', kind, age: 'just now' })
const SURVEY = file('Harbour survey.pdf', 'pdf')
const DECK = file('Harbour deck.pptx', 'slides')
const BAND = {
  plugin: 'docpeek', component: 'AbovePrompt', requestId: 'band', surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const
const ANSWER = { durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
/** Stands for the engine and the file reader; the list it returns holds the reader's calls. */
function world(on: Parameters<Body>[1], files: object[], kept: Record<string, unknown> = {}) {
  const ran: string[][] = []
  mock.store(on, kept)
  mock.clock(on)
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/mod' } }))
  on('process.run', (_, e) => {
    const [what = '', ...rest] = e.argv.slice(4)
    ran.push([what, ...rest])
    const said = what === 'paths' ? { files } : what === 'app' ? { app: 'Preview' } : {}
    return { value: { exitCode: 0, stdout: JSON.stringify(said), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return ran
}

test('a file named in an answer is offered, with its app, and opens from there', async ($, on) => {
  const ran = world(on, [SURVEY])
  await $.turn.complete({ ...ANSWER, answer: 'Saved to /work/Harbour survey.pdf.' })
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ key: 'peek0' }))?.text).toContain('Harbour survey.pdf')
  expect((await ui.find({ key: 'open' }))?.text).toContain('open in Preview')
  await ui.press({ key: 'open' })
  expect(ran.at(-1)).toEqual(['open', '/work/Harbour survey.pdf'])
  await ui.unmount()
})

test('several files are offered by name, and hide puts the line away', async ($, on) => {
  world(on, [DECK, SURVEY])
  await $.turn.complete({ ...ANSWER, answer: 'See a.pdf and b.pptx' })
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ key: 'peek0' }))?.text).toContain('Harbour deck.pptx')
  expect((await ui.find({ key: 'peek1' }))?.text).toContain('Harbour survey.pdf')
  expect(await ui.find({ key: 'open' })).toBeUndefined()
  await ui.press({ key: 'hide' })
  await ui.unmount()
  const again = await $.ui.mount(BAND)
  expect(await again.find({ key: 'peek0' })).toBeUndefined()
  await again.unmount()
})

test('the next prompt clears the line', async ($, on) => {
  world(on, [SURVEY])
  await $.turn.complete({ ...ANSWER, answer: 'Saved a.pdf' })
  await $.prompt.submit({ text: 'thanks', wait: false, origin: { kind: 'composer' } })
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ key: 'peek0' })).toBeUndefined()
  await ui.unmount()
})

test('nothing is read, or shown, for an answer that names no such file, or for a subagent', async ($, on) => {
  const ran = world(on, [SURVEY])
  await $.turn.complete({ ...ANSWER, answer: 'The PDF format is old. See notes.md.' })
  await $.turn.complete({ ...ANSWER, agentId: 'a1', answer: 'Saved a.pdf' })
  expect(ran).toEqual([])
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ key: 'peek0' })).toBeUndefined()
  await ui.unmount()
})

test('with offers off the line stays away', async ($, on) => {
  world(on, [SURVEY], { isOfferOff: true })
  await $.turn.complete({ ...ANSWER, answer: 'Saved a.pdf' })
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ key: 'peek0' })).toBeUndefined()
  await ui.unmount()
})

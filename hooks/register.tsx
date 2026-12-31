import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, UiScrollArgs } from 'claude-code'

import type { Block, Doc, FileRow, Filter, Hit, Kind, Named, Place, Search, Spot, Stop, Trail, View } from '../types'
import { layout, letters as letterOf, line as lineOf, nameOf } from './grid'
import { MEASURE, arrange, between, broken, cells, changeAt, contents, edited, fit, keyOf, keyOfChange, locate, marked, paper, plain, tag, wrapped } from './text'
import type { Drawn, Placed, Row } from './text'
import { type Words, keeper, naming as namingWord } from './changes'
import { type ChatFile, meantBy, naming as linesNaming, pointing, SHOWN } from './chat'
import { PICKS, picksOf, question, together } from './suggest'
import type { Candidate } from './suggest'

const PANE = 'peek'
const DEFAULT_MINUTES = 5
const WATCH_MS = 2500
/** How long a command that names a Word file waits at most while the file is read. */
const WAIT_MS = 500
/** The reader ends itself sooner than this; one that hangs in a way it cannot notice is ended here. */
const READER_MS = 25_000
/** `tests/copy.sh` puts a stand-in here, so that no window opens in a test. */
const QUICK_LOOK = '/usr/bin/qlmanage'
/** How many places the way back holds. */
const STOPS = 40
const KINDS: Record<Kind, string> = { pdf: 'PDF', word: 'Word', sheets: 'Excel', slides: 'PowerPoint' }
const FILTERS: [Filter, string][] = [['all', 'all'], ['pdf', 'PDF'], ['word', 'Word'], ['sheets', 'Excel'], ['slides', 'PowerPoint']]

const EMPTY: View = {
  screen: 'files', filter: 'all', query: '', files: [], inside: [], insideOf: 0, picks: [], isAsked: false, chat: [], typed: '', doc: null, last: null, search: null, seek: null, isLooking: false, asking: null, field: 0, preset: '',
  left: 0, row: null, isMarked: true, change: -1, isNoted: false, isFull: false, isNarrow: false, note: null, turn: 0,
}
const view = atom({ plugin: 'docpeek', key: 'view' } as const, EMPTY, { shape: 'view-7' })
const spot = atom({ plugin: 'docpeek', key: 'spot' } as const, { u: 1, k: -1 } as Spot, { shape: 'spot-1' })
/** The way back, and the way forward again after a step back. */
const trail = atom({ plugin: 'docpeek', key: 'trail' } as const, { past: [], ahead: [] } as Trail, { shape: 'trail-1' })
const named = atom({ plugin: 'docpeek', key: 'named' } as const, { files: [], isShown: false } as Named, { shape: 'named-3' })
/** File ending -> the app that opens it. */
const apps = atom({ plugin: 'docpeek', key: 'apps' } as const, {} as Record<string, string>, { shape: 'apps-1' })

/**
 * The state as last written, and how many places there are to go back to. A key waits 50 ms for its hook and
 * then does what it would have done without one, so on a busy Mac a hook that first reads the state is too late:
 * Escape would close the panel, and an arrow would scroll it. What a key does is decided from these.
 */
let now: View = EMPTY
let behind = 0
/** How many of those places are from before the panel was opened on its list: Escape there closes, and does not walk into them. */
let floor = 0
const change = ($: EngineInterface, fn: (v: View) => View) => update($, view, v => {
  const next = fn(v)
  return (now = next === v ? v : { ...next, turn: v.turn + 1 })
})
const tread = ($: EngineInterface, fn: (t: Trail) => Trail) => update($, trail, was => {
  const next = fn(was)
  behind = next.past.length
  floor = Math.min(floor, behind)
  return next
})
/**
 * What is typed between the key that asks for a field and the field: on a busy Mac that is long enough for a letter or
 * two, and each would press the button it is the hotkey of. They are held here and put in the field. Null otherwise.
 */
let early: { text: string; isSent: boolean; at: number } | null = null
/** What the open field last said it holds. */
let inField = ''
/** The field the panel was opened with, by its number. While it is empty there is nothing in it to take back. */
let first = 0
const isBlank = () => now.asking === 'name' && now.field === first && inField === '' && !early?.text
/** Held for two seconds at most: a field that has not come by then is not coming, and keys are keys again. */
const holding = () => (early !== null && Date.now() - early.at < 2000 ? early : null)
const FIELDS: Record<string, 'find' | 'goto' | 'name'> = { search: 'find', goto: 'goto', name: 'name' }
/** The hotkeys that are letters or figures, by their button: in the full window a held key is known only by what it pressed. */
const HOTKEYS: Record<string, string> = {
  open: 'o', look: 'v', reveal: 'r', copy: 'y', marks: 'd', 'change-next': 'n', 'change-prev': 'p', next: 'j', prev: 'k', goto: 'g', contents: 'h', notes: 'c', files: 'f', all: 'f', back: 'b', forward: 'w',
  aside: 'b', size: 'm', close: 'x', 'hit-next': 'n', 'hit-prev': 'p', 'hit-all': 'a', 'hit-end': 'e', 'kind-all': '1', 'kind-pdf': '2', 'kind-word': '3', 'kind-sheets': '4', 'kind-slides': '5',
  ask: 's', 'rows-next': ']', 'rows-prev': '[', right: '.', left: ',', search: '/', name: '/',
}
const TYPED = [...'abcdefghijklmnopqrstuvwxyz0123456789-\'.,/&%()']
/** When Escape last took a step back: the close that follows a key let through too late is refused. */
let escaped = 0
/** When a key that asks for a field was pressed, until the field is there: an Escape in between takes the field back, and is no close. */
let opening = 0
const isOpening = () => opening > 0 && Date.now() - opening < 2000
/** Whether that Escape came before the field was even asked for. */
const isTakenBack = () => isOpening() && escaped >= opening

type Timer = { cancel: () => void } | null
let idle: Timer = null
let watch: Timer = null
let placeTimer: Timer = null
let seenTimer: Timer = null
let followTimer: Timer = null
let seekTimer: Timer = null

// What the last drawing holds, top to bottom, and the element with the focus.
let rows: Row[] = []
/** How many rows stand under the last of them, inside what scrolls. */
let below = 0
/** Whether those rows are buttons to walk (files, contents, a sheet's rows) or words to scroll. */
let isList = true
let ring: string | null = null
// The window as the person last scrolled it; null while the focused row is known to be in view.
let scrolled: { offset: number; bodyRows: number; contentRows: number } | null = null
// Where the pane last stood. In the full window the engine keeps the keys: no `ui.key` is raised there,
// an arrow comes as a scroll of one row, and Escape always leaves for the side panel.
let seat: 'dock' | 'inline' | 'widget' | 'full' = 'dock'
// Counts the person's keys, presses and scrolls, so that settling after an open never undoes one.
let acts = 0
// Counts loads, so that a slow one never lands over a later one; and the next window, fetched ahead.
let loads = 0
let ahead: { path: string; stamp: string; aim: Aim; doc: Promise<Loaded> } | null = null
let failed: string | null = null
/** The search under way. There is only ever one: each reads the whole file, and quick typing would start another at every pause. */
let searching: Promise<void> = Promise.resolve()
/** Counts what is typed in the find field and what is asked of the file list, so that a slow answer never replaces a later one. */
let seeks = 0
let looks = 0
/** The file lists already made: a list comes up at once and is brought up to date behind. */
const lists = new Map<string, { files: FileRow[]; inside: FileRow[]; of: number; picks?: FileRow[]; chat?: FileRow[]; at: number }>()
/** The list Claude is being asked about, by the name it has in `lists`. */
let asked: { id: string; stop: AbortController } | null = null
/** Counts jumps. One takes several steps, and on a busy Mac the next can start before it is done: the older one then stops where it is. */
let jumps = 0
/** Counts answers and prompts, so that an offer read from an answer never appears after the next prompt. */
let talk = 0

/** Which window of which file the last drawing showed. A scroll is measured on what is drawn, so it waits for the right one. */
let drawnAs = ''
let drawnAt = 0
/** Which write of the view it showed. */
let drawnTurn = 0
const drawingOf = (v: View) => [v.screen, v.doc?.path, v.doc?.stamp, v.doc?.from, v.doc?.grid?.at, v.doc?.grid?.from, v.isNoted].join('|')
const pause = ($: EngineInterface, ms: number) => new Promise<void>(done => void $.clock.after(ms, () => done()))

/** While a page turns, a scroll may still be measured on the one before: for a moment it says nothing about where the person is. */
let turnedAt = 0
function turning() {
  seenTimer?.cancel()
  seenTimer = null
  turnedAt = Date.now()
}

/** Waits until what was last written is on screen, for a few seconds at the longest. */
async function shown($: EngineInterface, isStill = () => true) {
  const want = now.turn
  for (let n = 0; n < 200 && drawnTurn < want && isStill(); n++) await pause($, 15)
  await pause($, 25)
}

/** Brings something into view once what the state holds is on screen, unless the person has done something else meanwhile. */
async function bring($: EngineInterface, args: UiScrollArgs) {
  const since = acts
  turning()
  const want = drawingOf(await read($, view))
  const isNew = drawnAs !== want || Date.now() - drawnAt < 60
  if (isNew && (await isOpen($))) {
    for (let n = 0; n < 200 && drawnAs !== want && acts === since; n++) await pause($, 15)
    await pause($, 30)
  }
  turning()
  if (acts !== since) return
  // A window that could not be moved is no reason to say that the file did not open.
  await $.ui.scroll(args).catch(() => undefined)
  // A busy terminal may paint later than that: the same move again changes nothing where the first one landed.
  const again = (ms: number) => pause($, ms).then(() => (acts === since ? $.ui.scroll(args) : undefined))
  if (isNew) void again(150).then(() => again(450)).catch(() => undefined)
}

/** Where a step to either side of the sheet in view starts. */
let sides: { before: number | null; after: number | null } | null = null

/** The pane's width as last drawn, and what a sheet's cells get of it. */
let lastColumns = 80
const sheetRoom = (bodyColumns: number) => Math.max(19, bodyColumns - 6)

type Loaded = Doc & { error?: string }
type Aim = { around?: number; sheet?: number; start?: number; until?: number; row?: number }

const say = (error: unknown) => (error instanceof Error ? error.message : String(error))
const endOf = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase()
const bare = (name: string) => name.replace(/\.[^.]+$/, '')
const count = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : word.endsWith('ch') ? 'es' : 's'}`
/** One Chinese character says as much as two letters. */
const isWorth = (text: string) => cells(text) >= 2
const isPath = (text: string) => /^["'`]?(~|\/|\.\.?\/|file:)/.test(text)
/** Words that name a file outright, by a path or with its ending. They describe nothing, and are sent nowhere unless the person asks for that. */
const isNamed = (text: string) => isPath(text) || text.includes('/') || /\.(pdf|doc[xm]?|xls[xmb]?|ppt[xm]?|ppsx)["'`]?$/i.test(text.trim())
/** How many matches one list holds. */
const LISTED = 100

/**
 * A Word file or a PDF is drawn as white paper on a grey desk. These are names of the theme's own colors, so the page turns
 * dark in a dark window. A comment's tag is a yellow note in both, so it brings its own ink.
 */
const PAGE = { ink: 'text', paper: 'inverseText', desk: 'userMessageBackground' } as const
const NOTE = { color: '#6b5200', backgroundColor: '#fff0b3' } as const
/** What is new and what went, in the theme's colors for a change: strong in the change in view, pale in the others. */
const EDIT = {
  1: { backgroundColor: 'diffAdded' }, [-1]: { backgroundColor: 'diffRemoved', strikethrough: true },
} as const
const PALE = { 1: { backgroundColor: 'diffAddedDimmed' }, [-1]: { backgroundColor: 'diffRemovedDimmed', strikethrough: true } } as const

async function helper<T>($: EngineInterface, args: string[], input?: unknown): Promise<T & { error?: string }> {
  const { CLAUDE_PLUGIN_ROOT: root } = await $.process.hookEnv()
  const ran = await $.process.run(
    ['python3', '-IS', '-B', `${root}/tools/peek.py`, ...args],
    { timeoutMs: READER_MS, ...(input === undefined ? {} : { stdin: JSON.stringify(input) }) },
  )
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim().split('\n').pop() || 'The file reader stopped.')
  if (ran.isStdoutTruncated) throw new Error('That part of the file is too large to preview.')
  return JSON.parse(ran.stdout)
}

const note = ($: EngineInterface, text: string | null) => change($, v => ({ ...v, note: text }))
const isOpen = async ($: EngineInterface) => (await $.ui.panes()).some(pane => pane.id === PANE)

// ---- moving the focus, in the lists

/**
 * Gives a button or field the focus. The engine keeps the focus by its place from the top, so one given before a new
 * screen is drawn slides to a neighbour as buttons come and go above it: there it is given again on the new screen.
 */
async function moveTo($: EngineInterface, key: string) {
  ring = key
  scrolled = null
  const give = () => $.ui.focus({ requestId: PANE, key }).catch(() => undefined)
  const [since, want] = [acts, now.turn]
  const isStill = () => acts === since && ring === key
  const isBehind = drawnTurn < want
  await give()
  if (!isBehind || !(await isOpen($))) return
  await shown($, isStill)
  if (isStill()) await give()
}

const scale = () => {
  const last = rows[rows.length - 1]
  return scrolled && last ? Math.max(1, last.top + last.height + below) / Math.max(1, scrolled.contentRows) : 1
}

/** The first row whose top is in view, by the window the person last scrolled to. */
function firstSeen(): Row | undefined {
  if (!rows.length) return undefined
  const top = (scrolled?.offset ?? 0) * scale()
  return rows.find(row => row.top >= top - 0.5) ?? rows[rows.length - 1]
}

function isRingSeen(): boolean {
  if (!scrolled || !rows.length) return true
  const row = rows.find(one => one.key === ring)
  if (!row) return false
  const top = scrolled.offset * scale()
  return row.top < top + scrolled.bodyRows * scale() - 1 && row.top + row.height > top + 0.5
}

/** Up or down by one row of a list; false where the engine's own scroll is right. */
function walk($: EngineInterface, step: 1 | -1): boolean {
  if (!isList || !rows.length) return false
  if (!isRingSeen()) {
    void moveTo($, firstSeen()!.key)
    return true
  }
  const at = rows.findIndex(row => row.key === ring)
  const to = at < 0 ? rows[0] : rows[at + step]
  if (!to) return false
  void moveTo($, to.key)
  return true
}

// ---- closing by itself

async function minutes($: EngineInterface): Promise<number> {
  const kept = await $.store.get('minutes')
  return typeof kept === 'number' ? kept : DEFAULT_MINUTES
}

// Any press, key, scroll or typing in the pane starts the idle wait again.
async function touch($: EngineInterface) {
  const wait = await minutes($)
  idle?.cancel()
  idle = wait > 0 ? $.clock.after(wait * 60_000, () => void expire($, wait)) : null
}

async function expire($: EngineInterface, wait: number) {
  if (!(await isOpen($))) return
  await shut($)
  $.ui.toast(`Peek closed after ${count(wait, 'idle minute')}. /peek opens it where you were.`)
}

// ---- keeping the place

const places = async ($: EngineInterface) => ((await $.store.get('places')) as Record<string, Place> | undefined) ?? {}

/** Notes where the person is, once they have rested there a moment. */
function remember($: EngineInterface) {
  placeTimer?.cancel()
  placeTimer = $.clock.after(700, () => void keepPlace($))
}

async function keepPlace($: EngineInterface) {
  placeTimer?.cancel()
  placeTimer = null
  const { doc } = await read($, view)
  if (!doc) return
  const at = await read($, spot)
  const all = { ...(await places($)), [doc.path]: { ...at, at: await $.clock.now() } }
  await $.store.set('places', Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 100)))
}

// ---- loading

const stampOf = async ($: EngineInterface, path: string) => {
  const stat = await $.fs.stat(path)
  return `${Math.floor(stat.mtimeMs)}:${stat.size}`
}

// ---- earlier versions of Word files, to tell what changed

const unmarked = ({ changes, ...doc }: Doc): Doc => ({ ...doc, blocks: doc.blocks.map(({ diff, cut, above, ...block }) => block) })

const kept = keeper()
/** The readings under way, how many there have been, and which files the lines read before named. */
const readings = new Set<Promise<unknown>>()
let reading = 0
const linesRead = new Map<string, string[]>()
/** Whether Claude is at work on a prompt: what is sent meanwhile belongs to the same round. */
let isWorking = false

/** `/peek changes off`: then nothing is kept to tell changes by. */
const isKeepOff = async ($: EngineInterface) => (await $.store.get('isKeepOff')) === true

async function keep($: EngineInterface, what: { paths?: string[]; text?: string; have?: string[]; most?: number }, isAsked: boolean) {
  const read = ++reading
  const said = helper<{ files: Words[]; named: string[] }>($, ['texts'], what).catch(() => null)
  readings.add(said)
  const found = await said
  readings.delete(said)
  if (!found?.files || (await isKeepOff($))) return []
  kept.take(found.files, read, isAsked)
  if (isAsked) for (const path of found.named) Object.assign(kept.all.get(path) ?? {}, { isAsked })
  return found.named
}

/** Reads the Word files a prompt or a command names, before Claude changes them. */
async function keepNamed($: EngineInterface, input: unknown, isAsked = false) {
  const text = namingWord(input)
  if (text === '' || (await isKeepOff($))) return
  const had = linesRead.get(text)
  if (!isAsked && had?.length && had.every(path => kept.all.has(path))) return
  linesRead.set(text, await keep($, { text, have: [...kept.all.keys()] }, isAsked))
  if (linesRead.size > 100) linesRead.delete(linesRead.keys().next().value!)
}

/** Reads a Word file that Claude's answer named, unless its words are known. */
async function keepAnswered($: EngineInterface, path: string) {
  const one = kept.all.get(path)
  if (one) one.isAsked = true
  else if (!(await isKeepOff($))) await keep($, { paths: [path] }, true)
}

/** Reads again those that were saved since. */
async function recheck($: EngineInterface) {
  await Promise.all(readings)
  const late: string[] = []
  for (const [path, one] of kept.all) if ((await stampOf($, path).catch(() => one.now.stamp)) !== one.now.stamp) late.push(path)
  if (late.length) await keep($, { paths: late, most: late.length }, false)
}

/** Whether a file has changes the person has not been shown. */
async function hasNews($: EngineInterface, path: string) {
  if (!kept.all.has(path)) return false
  await recheck($)
  const one = kept.all.get(path)
  return one !== undefined && one.was !== null && !one.isSeen
}

const flags = (aim: Aim) => Object.entries(aim).flatMap(([name, n]) => (n === undefined ? [] : [`--${name}`, String(n)]))

async function load($: EngineInterface, path: string, aim: Aim): Promise<Loaded> {
  const stamp = await stampOf($, path).catch(() => '')
  if (ahead?.path === path && ahead.stamp === stamp) {
    if (aim.start !== undefined && ahead.aim.start === aim.start && ahead.aim.sheet === aim.sheet) return ahead.doc
    if (aim.around !== undefined && ahead.aim.around !== undefined && Math.abs(ahead.aim.around - aim.around) <= 1) {
      const doc = await ahead.doc
      if (!doc.error && holds(doc, aim.around)) return doc
    }
  }
  return { ...(await fetchPart($, path, aim, stamp)), stamp }
}

/** A window of a file, with what changed in it where an earlier version is known. */
async function fetchPart($: EngineInterface, path: string, aim: Aim, stamp: string): Promise<Doc & { error?: string }> {
  const one = kept.all.get(path)
  if (one && one.now.stamp !== stamp) await recheck($)
  const was = kept.all.get(path)?.was
  if (was) {
    const doc = await helper<Doc>($, ['load', path, ...flags(aim), '--was', '1'], { texts: was.texts }).catch(() => null)
    if (doc && !doc.error) return doc
  }
  // The first reading of a Word file also says what later versions are told by.
  const isNew = one === undefined && /\.doc[xm]$/i.test(path) && !(await isKeepOff($))
  const read = isNew ? ++reading : 0
  const only = () => helper<Doc & { words?: { stamp: string; texts: string[] } }>($, ['load', path, ...flags(aim)])
  const { words, ...doc } = await (isNew ? helper<Doc & { words?: { stamp: string; texts: string[] } }>($, ['load', path, ...flags(aim), '--tell', '1']).catch(only) : only())
  if (words) {
    const { name, folder, kind, age, mtime, size } = doc
    kept.take([{ path: doc.path, name, folder, kind, age, mtime, size, ...words }], read, true)
  }
  return doc
}

/** Whether a page is at hand with something after it, so that it can stand at the top. */
const holds = (doc: Doc, u: number) => u >= doc.from && (u < doc.to || (u === doc.to && doc.to === doc.total))

/** Fetches the window after this one, so that turning to it is instant. */
function fetchAhead($: EngineInterface, doc: Doc) {
  const aim: Aim | null = doc.grid
    ? doc.grid.to < doc.grid.rowsTotal ? { sheet: doc.grid.at, start: doc.grid.to + 1 } : null
    : doc.to < doc.total ? { around: doc.to } : null
  if (!aim) return
  const next = fetchPart($, doc.path, aim, doc.stamp).then(said => ({ ...said, stamp: doc.stamp }))
  const mine = { path: doc.path, stamp: doc.stamp, aim, doc: next }
  next.catch(() => { if (ahead === mine) ahead = null })
  ahead = mine
}

async function learnApp($: EngineInterface, path: string) {
  const end = endOf(path)
  if ((await read($, apps))[end]) return
  const { app } = await helper<{ app: string | null }>($, ['app', path])
  if (app) await update($, apps, all => ({ ...all, [end]: app }))
}

type Show = Aim & { to?: Spot | 'end' | null; words?: string; line?: string | null; isQuiet?: boolean }

/** Loads a file, or another window of it, and shows it; false, with the reason noted, when it cannot be read. */
async function show($: EngineInterface, path: string, { to = null, words, line = null, isQuiet = false, ...aim }: Show = {}): Promise<boolean> {
  const turn = ++loads
  const doc = await load($, path, aim).catch((error): { error: string } => ({ error: say(error) }))
  if (turn !== loads) return false
  if (doc.error !== undefined || !('blocks' in doc)) {
    if (!isQuiet) await note($, doc.error ?? 'That file could not be read.')
    return false
  }
  const before = await read($, view)
  const isSame = before.doc?.path === doc.path
  const isSameSheet = isSame && before.doc?.grid?.at === doc.grid?.at
  const one = kept.all.get(doc.path)
  if (one && doc.changes?.length && (await isOpen($))) one.isSeen = true
  await change($, v => ({
    ...v, screen: 'doc' as const, doc, asking: null, note: line, row: null, seek: null, typed: '', isLooking: false,
    left: isSameSheet ? v.left : 0, search: isSame ? v.search : null,
    isMarked: !one?.isHidden, change: isSame && before.doc?.stamp === doc.stamp ? v.change : -1,
  }))
  if (one) one.isAsked = true
  const first = doc.grid ? { u: doc.grid.at, k: doc.grid.from } : { u: doc.from, k: -1 }
  const at = to === 'end' ? { u: doc.to, k: -1 } : (to ?? first)
  await update($, spot, () => at)
  if (!isSame) {
    await $.store.set('last', doc.path)
    void learnApp($, doc.path).catch(() => undefined)
    void update($, named, now => (now.files.some(file => file.path === doc.path) ? { ...now, isShown: false } : now))
  }
  if (!isQuiet) await land($, doc, at, words)
  fetchAhead($, doc)
  return true
}

/** Where the focus rests while reading: Enter there turns the page, and never starts an app. */
const homeOf = (doc: Doc) => (doc.total > 1 ? 'next' : 'search')

/** Puts a place on screen once it is drawn. */
async function land($: EngineInterface, doc: Doc, at: Spot, words?: string) {
  turning()
  scrolled = null
  if (doc.grid) {
    const row = doc.grid.rows.find((_, n) => doc.grid!.from + n === at.k) ?? doc.grid.rows[0]
    if (!row) return void (await moveTo($, 'files'))
    await moveTo($, `r${row.r}`)
    return bring($, { in: PANE, to: { key: `r${row.r}` }, block: 'center' })
  }
  // A PDF's contents list knows only the page, so the heading is looked for by its words.
  const wanted = words ? plain(words).replace(/^[\d.\s]+/, '') : ''
  const head = wanted ? doc.blocks.find(b => b.u === at.u && b.text.length < 200 && plain(b.text).includes(wanted)) : undefined
  const isTop = at.u === doc.from && at.k < 0 && !head
  const key = head ? keyOf(head) : at.k < 0 ? (doc.unit === 'page' || doc.unit === 'slide' ? `u${at.u}` : keyOf({ u: at.u, k: 0 })) : keyOf(at)
  await moveTo($, homeOf(doc))
  await bring($, isTop ? { in: PANE, to: 'start' } : { in: PANE, to: { key }, block: 'start' })
  if (head) await update($, spot, () => ({ u: head.u, k: head.k }))
}

/** To a page, slide or section, loading the window that holds it when it is not at hand. */
async function goTo($: EngineInterface, at: Spot, words?: string) {
  jumps++
  const { doc } = await read($, view)
  if (!doc) return
  if (doc.grid) return void (await show($, doc.path, { sheet: at.u }))
  const u = Math.max(1, Math.min(doc.total, at.u))
  if (!holds(doc, u)) return void (await show($, doc.path, { around: u, to: { u, k: at.k }, words }))
  await change($, v => ({ ...v, screen: 'doc' as const, asking: null, note: null }))
  await update($, spot, () => ({ u, k: at.k }))
  await land($, doc, { u, k: at.k }, words)
  remember($)
}

// ---- going back

/** Where the person is, as a place to come back to. */
async function standing($: EngineInterface): Promise<Stop | null> {
  const v = await read($, view)
  if (v.screen === 'files') return { path: null, name: v.query, where: '', u: 0, k: 0, left: 0, query: v.query, filter: v.filter }
  if (!v.doc) return null
  const at = await read($, spot)
  const grid = v.doc.grid
  const row = grid?.rows[at.k - grid.from]?.r
  const where = grid ? `${grid.sheets.length > 1 ? `${fit(grid.sheets[grid.at - 1]?.name ?? '', 16)}, ` : ''}row ${row ?? 1}` : `${v.doc.unit} ${at.u}`
  return { path: v.doc.path, name: v.doc.name, where, u: at.u, k: at.k, left: v.left, query: '', filter: v.filter }
}

const isSameStop = (a: Stop, b: Stop) => a.path === b.path && a.u === b.u && a.k === b.k && a.query === b.query

/** Notes the place before a jump. Turning a page is not one: the way back leads over jumps alone. */
async function leave($: EngineInterface) {
  const stop = await standing($)
  if (!stop) return
  // The oldest place makes room for this one.
  if (behind === STOPS) floor = Math.max(0, floor - 1)
  await tread($, ({ past }) => {
    const last = past[past.length - 1]
    return { past: last && isSameStop(last, stop) ? past : [...past, stop].slice(-STOPS), ahead: [] }
  })
}

/** What a step along the trail leads to, in a few words. */
const nameOfStop = (stop: Stop, doc: Doc | null) =>
  stop.path === null ? (stop.query ? `"${fit(stop.query, 18)}"` : 'files') : stop.path === doc?.path ? stop.where : fit(bare(stop.name), 24)

async function go($: EngineInterface, step: 1 | -1) {
  jumps++
  const { past, ahead: next } = await read($, trail)
  const from = step === -1 ? past : next
  const to = from[from.length - 1]
  if (!to) return
  const at = await standing($)
  const stop = at && !isSameStop(at, to) ? at : null
  const rest = from.slice(0, -1)
  const isThere = to.path === null || (await stampOf($, to.path).then(() => true, () => false))
  if (!isThere) {
    await tread($, all => (step === -1 ? { ...all, past: rest } : { ...all, ahead: rest }))
    return void (await note($, `${to.name} is no longer there.`))
  }
  await tread($, all => (step === -1
    ? { past: rest, ahead: stop ? [...all.ahead, stop] : all.ahead }
    : { past: stop ? [...all.past, stop] : all.past, ahead: rest }))
  if (to.path === null) return pick($, await files($, to.query, to.filter), at?.path)
  await openAt($, to.path, to, to.left)
}

/** A file at a place in it, without loading again what is at hand. */
async function openAt($: EngineInterface, path: string, at: Spot, left = 0) {
  jumps++
  const { doc } = await read($, view)
  const isHere = doc?.path === path && (doc.grid ? doc.grid.at === at.u && at.k >= doc.grid.from && at.k <= doc.grid.to : holds(doc, at.u))
  if (doc && isHere) {
    loads++
    await change($, v => ({ ...v, screen: 'doc' as const, asking: null, note: null, seek: null, typed: '', isLooking: false, row: null, left: doc.grid ? left : v.left }))
    await update($, spot, () => ({ u: at.u, k: at.k }))
    await land($, doc, at)
    return remember($)
  }
  const isSheet = /xls/.test(endOf(path))
  if (!(await show($, path, isSheet ? { sheet: at.u, start: Math.max(1, at.k - 20), to: at } : { around: at.u, to: at }))) return
  if (left > 0) await change($, v => ({ ...v, left }))
  remember($)
}

/** The next or previous page, slide, section or sheet. */
async function turn($: EngineInterface, step: 1 | -1) {
  const { doc, screen, row } = await read($, view)
  if (!doc) return
  if (screen === 'row' && doc.grid) {
    const at = doc.grid.rows.findIndex(one => one.r === row)
    const to = doc.grid.rows[at + step]
    if (to) await change($, v => ({ ...v, row: to.r }))
    return
  }
  if (doc.grid) {
    let to = doc.grid.at + step
    while (doc.grid.sheets[to - 1]?.hidden) to += step
    if (doc.grid.sheets[to - 1]) await show($, doc.path, { sheet: to })
    return
  }
  const here = await read($, spot)
  // Back, from part way down a page, goes to the top of that page first.
  const isInside = step === -1 && here.k > 0
  const to = isInside ? here.u : here.u + step
  if (to < 1 || to > doc.total) return
  await goTo($, { u: to, k: -1 })
}

/** More rows of a long sheet, or more columns of a wide one. */
async function moreRows($: EngineInterface, step: 1 | -1) {
  const grid = (await read($, view)).doc?.grid
  const path = (await read($, view)).doc?.path
  if (!grid || !path) return
  if (step === 1 && grid.to < grid.rowsTotal) await show($, path, { sheet: grid.at, start: grid.to + 1 })
  if (step === -1 && grid.from > 1) await show($, path, { sheet: grid.at, until: grid.from - 1, to: { u: grid.at, k: grid.from - 1 } })
}

/** The files on the list, in the order they are drawn. */
const listed = (v: View, said: Named) => {
  const isPicked = (file: FileRow) => v.picks.some(one => one.path === file.path)
  const inChat = (v.typed !== '' ? [] : v.query !== '' ? v.chat : said.files).filter(file => (v.filter === 'all' || file.kind === v.filter) && !isPicked(file))
  const seen = v.typed === '' && v.query === '' ? (v.doc ?? v.last) : null
  const last = seen && (v.filter === 'all' || seen.kind === v.filter) && !inChat.some(file => file.path === seen.path) ? [seen] : []
  const rest = v.files.filter(file => ![...inChat, ...last].some(one => one.path === file.path))
  const [byName, inside] = [rest.filter(file => !isPicked(file)), v.inside.filter(file => !isPicked(file))]
  return { picks: v.picks, inChat, last, rest: byName, inside, all: [...v.picks, ...inChat, ...last, ...byName, ...inside] }
}

/**
 * The newest files, or those whose name has the words. A list made before comes up at once and is brought up to date behind;
 * a new one is waited for. While a name is being typed the old list stays until the new one is here.
 */
async function files($: EngineInterface, query = '', filter?: Filter, isTyped = false): Promise<FileRow[]> {
  const kind = filter ?? now.filter
  const id = `${kind}|${query}`
  const mine = ++looks
  jumps++
  const had = lists.get(id)
  // Of what Claude suggested for these words, another kind shows its own.
  const picks = had?.picks ?? (query ? lists.get(`all|${query}`)?.picks?.filter(file => file.kind === kind) : undefined) ?? []
  const chat = had?.chat ?? (query ? lists.get(`all|${query}`)?.chat : undefined) ?? []
  if (asked && !asked.id.endsWith(`|${query}`)) stopAsking()
  const isAsked = asked?.id === id
  const shape = (v: View) => (isTyped ? { ...v, typed: query } : { ...v, screen: 'files' as const, filter: kind, query, typed: '', asking: null, row: null, seek: null })
  await change($, v => ({ ...shape(v), files: had?.files ?? (isTyped ? v.files : []), inside: had?.inside ?? [], insideOf: had?.of ?? 0, picks, chat, isAsked, note: null, isLooking: !had }))
  // The words just typed were looked up a moment ago.
  const fresh = had && query && Date.now() - had.at < 60_000 ? null : (async () => {
    const { files: found, error } = await helper<{ files: FileRow[] }>($, query ? ['find', kind, query] : ['recent', kind])
      .catch((e): { files: FileRow[]; error: string } => ({ files: [], error: say(e) }))
    const list = found ?? []
    if (!error) lists.set(id, { files: list, inside: lists.get(id)?.inside ?? [], of: lists.get(id)?.of ?? 0, picks: lists.get(id)?.picks, chat, at: Date.now() })
    if (lists.size > 40) lists.delete(lists.keys().next().value!)
    if (mine !== looks) return list
    const before = listed(now, await read($, named)).all
    const held = /^f(\d+)$/.exec(ring ?? '')
    await change($, v => (mine !== looks ? v : {
      ...v, files: list, isLooking: false,
      note: error ?? (list.length || v.inside.length || v.picks.length || listed(v, { files: [], isShown: false }).inChat.length || isTyped ? null : query ? `No file here has "${query}" in its name.` : 'No files of this kind yet.'),
    }))
    // The row with the focus keeps it, wherever the new list has put its file.
    const path = held ? before[Number(held[1])]?.path : undefined
    const at = path === undefined ? -1 : listed(now, await read($, named)).all.findIndex(file => file.path === path)
    if (mine === looks && had && at >= 0 && `f${at}` !== ring) await moveTo($, `f${at}`)
    return list
  })()
  if (!fresh) return had!.files
  if (!had) return fresh
  void fresh.catch(() => undefined)
  return had.files
}

type Found = { files: FileRow[]; of: number }

/** Files that say the words, added below those that have them in their names. */
async function lookInside($: EngineInterface, query: string) {
  const mine = looks
  const kind = now.filter
  const isStill = () => mine === looks && now.screen === 'files' && now.query === query
  await change($, v => (isStill() ? { ...v, isLooking: true, note: null } : v))
  // With no name to go by, Claude may have to be asked, so what it chooses from is gathered meanwhile.
  const pool = now.files.length === 0 && now.picks.length === 0 && asked === null && !isNamed(query) ? gather($, kind, query) : null
  void pool?.catch(() => undefined)
  const { files: found, of = 0, error } = await helper<Found>($, ['inside', kind, query]).catch((e): Found & { error: string } => ({ files: [], of: 0, error: say(e) }))
  const inside = found ?? []
  const had = lists.get(`${kind}|${query}`)
  if (had) lists.set(`${kind}|${query}`, { ...had, inside, of })
  if (!isStill()) return
  const isFirst = now.files.length === 0 && now.picks.length === 0
  if (pool && !inside.length) {
    await change($, v => (isStill() ? { ...v, isLooking: false } : v))
    return suggest($, query, pool)
  }
  await change($, v => (isStill() ? { ...v, inside, insideOf: of, isLooking: false, note: error ?? (listed({ ...v, inside }, { files: [], isShown: false }).all.length ? null : `No file here has "${query}" in its name or inside.`) } : v))
  if (isFirst && inside.length) await moveTo($, 'f0')
}

// ---- files Claude suggests, for words that describe a file and are nowhere in one

type Pool = { files: Candidate[]; today: string }

/** The files this chat has named, last named first; `isClaude`: only those Claude named. */
async function chatFiles($: EngineInterface, isClaude = false): Promise<ChatFile[]> {
  const rows = await $.session.messages({ last: 300 }).catch(() => [])
  const texts = 'deny' in rows ? [] : linesNaming(rows.filter(row => !isClaude || row.role === 'assistant').map(row => row.text))
  const { files: found } = texts.length ? await helper<{ files: ChatFile[] }>($, ['chat'], { texts }).catch(() => ({ files: [] })) : { files: [] }
  if (found?.length) return found
  // After the chat was shortened its messages are gone, but what the last answer named is still known.
  return (await read($, named)).files.map(file => ({ ...file, day: '', turn: 0 }))
}

/**
 * Words that point at the chat, as "the paper you just showed me" does. The files it has named are put on the list for these words;
 * null when the words do not, or when it has named none.
 */
async function pointed($: EngineInterface, query: string) {
  const how = isPath(query) ? null : pointing(query)
  if (!how) return null
  const said = await chatFiles($, how.isClaude)
  if (!said.length) return null
  const meant = meantBy(query, how, said)
  lists.set(`all|${query}`, { files: [], inside: [], of: 0, chat: meant.files, at: Date.now() })
  return meant
}

const gather = ($: EngineInterface, kind: Filter, query: string) => helper<Pool>($, ['pool', kind, query])

/** `/peek suggestions off`: then no list of names is ever sent. */
const isAskOff = async ($: EngineInterface) => (await $.store.get('isAskOff')) === true

function stopAsking() {
  asked?.stop.abort()
  asked = null
}

/** Asks Claude which files the words may mean. It chooses from a list of names and opens nothing: the person does. */
async function suggest($: EngineInterface, query: string, pool = gather($, now.filter, query)) {
  const kind = now.filter
  const id = `${kind}|${query}`
  if (asked?.id === id) return
  if (await isAskOff($)) {
    void pool.catch(() => undefined)
    return void (await change($, v => (v.screen !== 'files' || v.query !== query ? v : {
      ...v, isLooking: false, note: `${v.files.length + v.inside.length + v.chat.length ? '' : `No file here has "${query}" in its name or inside. `}Claude is not asked: /peek suggestions on changes that.`,
    })))
  }
  stopAsking()
  const mine = (asked = { id, stop: new AbortController() })
  const since = acts
  const isHere = () => now.screen === 'files' && now.query === query && now.filter === kind
  await change($, v => (isHere() ? { ...v, isAsked: true, note: null } : v))
  const picks = await (async () => {
    const [{ files: gathered, today, error }, inChat] = await Promise.all([pool, chatFiles($).catch(() => [])])
    if (error || !gathered) return null
    const found = together(gathered, inChat.filter(file => file.day !== '' && (kind === 'all' || file.kind === kind)))
    const said = await $.model.complete(
      { model: 'haiku', prompt: question(query, found, today), schema: PICKS, effort: 'low', maxTokens: 800, timeoutMs: 25_000 },
      { signal: mine.stop.signal },
    )
    return said.isAnswered ? picksOf(said.text, found) : null
  })().catch(() => null)
  if (asked !== mine) return
  asked = null
  if (picks) lists.set(id, { files: [], inside: [], of: 0, at: Date.now(), ...lists.get(id), picks })
  if (!isHere()) return void (await change($, v => ({ ...v, isAsked: false })))
  const held = /^f(\d+)$/.exec(ring ?? '')
  const path = held && acts !== since ? listed(now, await read($, named)).all[Number(held[1])]?.path : undefined
  const isBare = now.files.length + now.inside.length + now.chat.length === 0
  await change($, v => (!isHere() ? { ...v, isAsked: false } : {
    ...v, picks: picks ?? [], isAsked: false,
    note: picks === null ? `${isBare ? `No file here has "${query}" in its name or inside. ` : ''}Claude could not be asked just now.`
      : picks.length ? null : isBare ? `No file here has "${query}" in its name or inside, and Claude found none that fits.` : 'Claude found no other that fits.',
  }))
  if (picks?.length && isHere() && now.asking === null) await pick($, [], path)
}

/** What the person asked the file list for: by name at once, then by what the files say. A path is a file, not words to look for. */
async function hunt($: EngineInterface, text: string) {
  const query = text.trim()
  const meant = query ? await pointed($, query) : null
  // The same list again is no place to come back to.
  if (meant?.one || query !== now.query) await leave($)
  if (meant?.one) return openFile($, meant.one.path)
  const list = await files($, query)
  await pick($, list)
  if (meant) return void (meant.isOpen && !isNamed(query) && suggest($, query).catch(() => undefined))
  if (query && !isPath(query)) void lookInside($, query).catch(() => undefined)
}

/** The focus on a list: on the file that was open, or on the first. */
async function pick($: EngineInterface, list: FileRow[], path?: string | null) {
  const { all } = listed(now, await read($, named))
  const at = path ? all.findIndex(file => file.path === path) : -1
  const key = all.length || list.length ? `f${Math.max(0, at)}` : 'kind-all'
  const since = acts
  await moveTo($, key)
  // The engine keeps the focus by counting from the top. The field above the list may still have stood there on a busy Mac, so it is given once more.
  void pause($, 250).then(() => (acts === since && ring === key ? $.ui.focus({ requestId: PANE, key }) : undefined)).catch(() => undefined)
}

/** Makes the list for these words the place `b` goes back to. */
const leadBack = ($: EngineInterface, query: string) =>
  tread($, ({ past, ahead }) => ({ past: [...past, { path: null, name: query, where: '', u: 0, k: 0, left: 0, query, filter: 'all' as const }], ahead }))

async function openFile($: EngineInterface, path: string) {
  // One that changed opens at the first change, not where the person last was.
  if ((await hasNews($, path)) && (await show($, path, { isQuiet: true })) && now.doc?.changes?.length) return toChange($, 0)
  const place = (await places($))[path]
  await (place ? openAt($, path, place) : show($, path))
}

/** From the list: a file found by what it says opens at the first match. */
async function choose($: EngineInterface, file: FileRow) {
  const words = file.said ? now.query : ''
  await leave($)
  if (words && (await show($, file.path, { isQuiet: true }))) return find($, words, true)
  await openFile($, file.path)
}

// ---- the file itself: its app, Finder, Quick Look, its path

async function hand($: EngineInterface, how: 'open' | 'reveal', path: string) {
  const { error } = await helper<object>($, [how, path]).catch((e): { error: string } => ({ error: say(e) }))
  if (error) $.ui.toast(`Not opened: ${error}`)
}

/** The page as it really looks, in the Mac's own preview window; it closes on the same idle limit. */
async function look($: EngineInterface, path: string) {
  const wait = await minutes($)
  void $.process.run([QUICK_LOOK, '-p', path], { timeoutMs: Math.min(wait || 10, 10) * 60_000 }).catch(() => undefined)
}

// ---- finding

const ask = async ($: EngineInterface, what: 'find' | 'goto' | 'name') => {
  const isLate = isTakenBack()
  opening = 0
  if (isLate) return void (early = null)
  const held = (early = holding() ?? { text: '', isSent: false, at: Date.now() })
  const field = Date.now()
  inField = ''
  now = { ...now, asking: what }
  await change($, v => ({ ...v, asking: what, field, preset: '', note: null, typed: '', ...(what === 'find' ? { screen: 'doc' as const, seek: null } : {}) }))
  await fill($, what, held)
}

/** Gives the field just drawn the keyboard, and what was typed before it was there. */
async function fill($: EngineInterface, what: 'find' | 'goto' | 'name', held: typeof early & {}) {
  await moveTo($, `ask${now.field}`)
  if (early !== held) return
  early = null
  if (held.isSent) return answer($, held.text)
  if (!held.text) return
  // What was held goes in front of what the field was given meanwhile. On a Mac too busy to keep up a letter may still
  // be lost or out of its place, where the person sees it; what matters is that none of them pressed a button.
  const given = inField
  await change($, v => ({ ...v, preset: held.text + given }))
  await shown($)
  if (now.asking !== what) return
  const text = inField === given ? held.text + given : inField
  inField = text
  if (what === 'find') typing($, text)
  if (what === 'name') naming($, text)
}

/** Looks a file through; null when a later search has started meanwhile. */
async function sought($: EngineInterface, path: string, want: string, mine: number): Promise<(Search & { error?: string }) | null> {
  const before = searching
  let done = () => {}
  searching = new Promise(end => { done = end })
  await before
  const said = mine !== seeks ? null : await helper<Pick<Search, 'hits' | 'total' | 'held'>>($, ['search', path, want])
    .catch((e): { hits: []; total: 0; held: 0; error: string } => ({ hits: [], total: 0, held: 0, error: say(e) }))
  done()
  return said && mine === seeks ? { ...said, hits: said.hits ?? [], text: want, at: 0, on: null } : null
}

/** While words are typed in the find field their matches are listed, in the place of the page. */
function typing($: EngineInterface, value: string) {
  const want = value.trim().replace(/\s+/g, ' ')
  const mine = ++seeks
  seekTimer?.cancel()
  const isOff = () => mine !== seeks || now.asking !== 'find'
  if (!isWorth(want)) return void change($, v => (isOff() ? v : { ...v, screen: 'doc' as const, seek: null, isLooking: false }))
  seekTimer = $.clock.after(180, () => void (async () => {
    const { doc } = await read($, view)
    if (!doc || isOff()) return
    const slow = $.clock.after(400, () => void change($, v => (isOff() ? v : { ...v, isLooking: true })))
    const seek = await sought($, doc.path, want, mine)
    slow.cancel()
    if (seek) await change($, v => (isOff() ? v : { ...v, screen: 'results' as const, seek, isLooking: false, note: seek.error ?? null }))
  })().catch(() => undefined))
}

/** While a file's name is typed the list follows. */
function naming($: EngineInterface, value: string) {
  const want = value.trim()
  seekTimer?.cancel()
  if (isPath(want)) return
  seekTimer = $.clock.after(250, () => {
    if (now.asking === 'name' && now.typed !== want && (want === '' || isWorth(want))) void files($, want, undefined, true).catch(() => undefined)
  })
}

/** Searches the file and goes to the first match from here on. `isFresh`: it was opened for this, so there is nowhere in it to come back to. */
async function find($: EngineInterface, text: string, isFresh = false) {
  const want = text.trim().replace(/\s+/g, ' ')
  const { doc, seek: had } = await read($, view)
  const mine = ++seeks
  seekTimer?.cancel()
  if (!doc) return
  if (!want) {
    await change($, v => ({ ...v, screen: 'doc' as const, asking: null, seek: null, typed: '', isLooking: false }))
    return land($, doc, await read($, spot))
  }
  if (had?.text !== want) await change($, v => ({ ...v, isLooking: true }))
  const seek = had?.text === want ? had : await sought($, doc.path, want, mine)
  if (!seek) return
  if (!seek.hits.length) {
    const said = (seek as { error?: string }).error ?? `"${want}" is not in this file.`
    await change($, v => ({ ...v, screen: 'doc' as const, asking: null, search: null, seek: null, typed: '', isLooking: false, note: said }))
    return void (await moveTo($, 'search'))
  }
  const here = await read($, spot)
  const from = doc.grid ? seek.hits.findIndex(({ u, k = 0 }) => u > here.u || (u === here.u && k >= here.k)) : seek.hits.findIndex(({ u }) => u >= here.u)
  await toMatch($, seek, isFresh ? 0 : Math.max(0, from), !isFresh)
}

/** To one of the matches; `isJump` when it starts from a place worth coming back to. */
async function toMatch($: EngineInterface, search: Search, at: number, isJump = false) {
  const mine = ++jumps
  if (isJump) await leave($)
  const { doc } = await read($, view)
  const hit = search.hits[at]
  if (!doc || !hit || mine !== jumps) return
  const text = search.text
  await change($, v => ({ ...v, search: { ...search, at, on: null }, seek: null, typed: '', isLooking: false, asking: null, screen: 'doc' as const, row: null, note: null }))
  if (mine !== jumps) return
  if (doc.grid) {
    const k = Math.max(1, hit.k ?? 1)
    const isHere = doc.grid.at === hit.u && k >= doc.grid.from && k <= doc.grid.to
    if (!isHere) await show($, doc.path, { sheet: hit.u, start: Math.max(1, k - 20), to: { u: hit.u, k } })
    else {
      await update($, spot, () => ({ u: hit.u, k }))
      await land($, doc, { u: hit.u, k })
    }
    const { doc: then } = await read($, view)
    return then && hit.c !== undefined && mine === jumps ? reveal($, then, hit.c) : undefined
  }
  if (hit.u < doc.from || hit.u > doc.to) await show($, doc.path, { around: hit.u, isQuiet: true })
  const { doc: then } = await read($, view)
  if (!then || mine !== jumps) return
  const found = locate(then, hit, text)
  if (!found) return goTo($, { u: hit.u, k: -1 })
  // A match in the speaker's notes or a comment is of no use folded away.
  await change($, v => ({ ...v, isNoted: v.isNoted || found.note >= 0, search: v.search && { ...v.search, on: { u: found.block.u, k: found.block.k, nth: found.nth, note: found.note } } }))
  if (mine === jumps) await toBlock($, found.block)
}

/** The match after or before the one in view. */
async function toHit($: EngineInterface, step: 1 | -1) {
  const { search } = await read($, view)
  if (search?.hits.length) await toMatch($, search, (search.at + step + search.hits.length) % search.hits.length)
}

/** Every match on one list, with the one in view in focus. */
async function listAll($: EngineInterface) {
  await change($, v => ({ ...v, screen: 'results' as const, seek: v.search, note: null }))
  if (now.seek) await moveTo($, `h${now.seek.at}`)
}

async function endSearch($: EngineInterface) {
  await change($, v => ({ ...v, search: null, note: null }))
  const { doc } = await read($, view)
  const at = await read($, spot)
  if (doc) await moveTo($, doc.grid ? `r${(doc.grid.rows[at.k - doc.grid.from] ?? doc.grid.rows[0])?.r}` : homeOf(doc))
}

/** Moves a sheet sideways until a column is in view. */
async function reveal($: EngineInterface, doc: Doc, c: number) {
  const grid = doc.grid
  if (!grid?.columns.includes(c)) return
  const v = await read($, view)
  const sheet = layout(grid, v.left, sheetRoom(lastColumns))
  if (!sheet.shown.some(one => one.c === c)) await change($, was => ({ ...was, left: grid.columns.indexOf(c) }))
}

const toBlock = ($: EngineInterface, block: Block) => toPlace($, block, keyOf(block), 'hit-next')

/** To what is drawn under a key, with the focus on the button that goes on from there. */
async function toPlace($: EngineInterface, { u, k }: Spot, key: string, button: string) {
  scrolled = null
  await update($, spot, () => ({ u, k }))
  await moveTo($, button)
  const since = acts
  if (await isOpen($)) await shown($, () => acts === since)
  // In a table a whole row goes by the name of its first cell.
  const row = rows.find(one => one.key === key) ?? rows.find(one => one.u === u && one.k === k)
  if (acts === since) await bring($, { in: PANE, to: { key: row?.key ?? key }, block: 'center' })
  remember($)
}

/** To one of the changes; `isJump` when it starts from a place worth coming back to. */
async function toChange($: EngineInterface, at: number, isJump = false) {
  const mine = ++jumps
  if (isJump) await leave($)
  const { doc } = await read($, view)
  const one = doc?.changes?.[at]
  if (!doc || !one || mine !== jumps) return
  if ((one.u < doc.from || one.u > doc.to) && !(await show($, doc.path, { around: one.u, isQuiet: true }))) return
  if (mine !== jumps) return
  await change($, v => ({ ...v, change: at, isMarked: true, screen: 'doc' as const, asking: null, note: null }))
  await toPlace($, one, keyOfChange(one), 'change-next')
}

/** The change after or before the one in view; the first time, the next one from where the person is. */
async function stepChange($: EngineInterface, step: 1 | -1) {
  const { doc, change: at } = await read($, view)
  const all = doc?.changes ?? []
  if (!all.length) return
  if (at >= 0) return toChange($, (at + step + all.length) % all.length)
  const here = await read($, spot)
  const next = all.findIndex(one => one.u > here.u || (one.u === here.u && one.k >= here.k))
  await toChange($, step === 1 ? Math.max(0, next) : next < 1 ? all.length - 1 : next - 1, true)
}

/** Marks the changes, or shows the file as it now is. */
async function mark($: EngineInterface, isMarked: boolean) {
  const { doc } = await read($, view)
  if (!doc) return
  const one = kept.all.get(doc.path)
  if (one) one.isHidden = !isMarked
  await change($, v => ({ ...v, isMarked, change: -1, note: null }))
  await land($, doc, await read($, spot))
}

async function answer($: EngineInterface, text: string) {
  const { asking, doc } = await read($, view)
  if (asking === 'find') return find($, text)
  if (asking === 'name') return hunt($, text)
  const n = Number(text.trim())
  await change($, v => ({ ...v, asking: null }))
  if (!doc || !text.trim() || !Number.isInteger(n) || n < 1) return
  await leave($)
  if (!doc.grid) return goTo($, { u: n, k: -1 })
  if (!(await show($, doc.path, { sheet: doc.grid.at, row: n, isQuiet: true }))) return
  // The row itself, or where it is missing the next one there is.
  const { doc: then } = await read($, view)
  const grid = then?.grid
  if (!then || !grid) return
  const found = grid.rows.findIndex(one => one.r >= n)
  const at = { u: grid.at, k: grid.from + (found < 0 ? grid.rows.length - 1 : found) }
  await update($, spot, () => at)
  await land($, then, at)
}

/** One step back: out of a field, the matches, the contents or a row's card, then out of a search; in the file list, to where it was opened from. */
async function back($: EngineInterface) {
  const v = await read($, view)
  early = null
  seeks++
  seekTimer?.cancel()
  if (v.screen === 'files') {
    if (v.asking && !isBlank()) return pick($, await files($, v.query))
    return go($, -1)
  }
  if (!v.doc) return
  if (v.screen === 'doc' && v.asking === null && v.search) return endSearch($)
  await change($, was => ({ ...was, asking: null, screen: 'doc' as const, seek: null, typed: '', isLooking: false, row: null, note: null }))
  if (v.doc.grid && v.row !== null) return void (await moveTo($, `r${v.row}`), await bring($, { in: PANE, to: { key: `r${v.row}` }, block: 'center' }))
  await land($, v.doc, await read($, spot))
}

/** Whether Escape has a step to take back before it closes the panel. */
const isAside = (v: View) => (v.asking !== null && !isBlank()) || (v.screen === 'files' ? behind > floor : v.doc !== null && (v.screen !== 'doc' || v.search !== null))

// ---- the pane

type Prefs = { isNoted?: boolean; isNarrowFull?: boolean; isWideFull?: boolean }
const readPrefs = async ($: EngineInterface) => ((await $.store.get('prefs')) as Prefs | undefined) ?? {}

async function open($: EngineInterface, isFull: boolean) {
  await $.ui.open({
    id: PANE, title: 'Peek', focus: true, closeOnEscape: true, rows: 40, columns: 112, backgroundColor: 'transparent',
    ...(isFull ? { placement: 'full' as const } : {}),
  })
  watch?.cancel()
  watch = $.clock.every(WATCH_MS, () => void follow($).catch(() => undefined))
}

/** The panel follows the file: saved elsewhere, by Claude or in its own app, it is read again in place. */
async function follow($: EngineInterface) {
  const { doc, screen } = await read($, view)
  if (!doc || screen === 'files') return
  const stamp = await stampOf($, doc.path).catch(() => doc.stamp)
  if (stamp === doc.stamp || stamp === failed) return
  ahead = null
  const at = await read($, spot)
  const aim: Aim = doc.grid ? { sheet: doc.grid.at, start: doc.grid.from } : { around: at.u }
  const isRead = await show($, doc.path, { ...aim, to: at, isQuiet: true, line: 'The file changed, so this is the new version.' })
  failed = isRead ? null : stamp
  if (isRead) $.clock.after(6000, () => void change($, v => (v.note?.startsWith('The file changed') ? { ...v, note: null } : v)))
}

/** What closing ends. The engine does not run this mod's own `ui.close` hook on a close it asks for itself, so `shut` does it too. */
async function tidy($: EngineInterface) {
  idle?.cancel()
  stopAsking()
  watch?.cancel()
  watch = null
  await keepPlace($)
  early = null
  seeks++
  seekTimer?.cancel()
  await change($, v => ({ ...v, asking: null, note: null, seek: null, typed: '', isLooking: false, isAsked: false, screen: v.screen === 'results' ? 'doc' as const : v.screen }))
}

async function shut($: EngineInterface) {
  stopAsking()
  await $.ui.close({ id: PANE })
  await tidy($)
}

/**
 * The list of files with its search field ready to type in. The field is in the panel's first drawing, and the list fills in
 * behind it; what is typed before the field has the keyboard is held for it.
 */
async function home($: EngineInterface) {
  const isBack = await isOpen($)
  floor = isBack ? 0 : behind
  const field = (first = Date.now())
  const held = (early = { text: '', isSent: false, at: field })
  inField = ''
  ring = `ask${field}`
  await change($, v => ({
    ...v, screen: 'files' as const, filter: 'all' as const, query: '', files: [], inside: [], insideOf: 0, picks: [], chat: [], isAsked: false,
    asking: 'name' as const, field, preset: '', row: null,
  }))
  void files($, '', 'all', true).catch(() => undefined)
  void recall($).catch(() => undefined)
  await open($, now.isFull)
  held.at = Date.now()
  await touch($)
  await fill($, 'name', held)
}

/** The file opened last, where that was in an earlier session. */
async function recall($: EngineInterface) {
  const path = now.doc ? undefined : ((await $.store.get('last')) as string | undefined)
  if (path === undefined) return
  const { files: found } = await helper<{ files: FileRow[] }>($, ['find', 'all', path])
  // A row more would move the others from under the focus.
  if (found?.[0] && !ring?.startsWith('f')) await change($, v => ({ ...v, last: found[0]! }))
}

async function start($: EngineInterface, columns: number, path: string | null, list: { query: string } | 'home' | null) {
  const prefs = await readPrefs($)
  const was = await read($, view)
  behind = (await read($, trail)).past.length
  floor = 0
  if (was.doc && was.screen !== 'files' && (list || (path !== null && path !== was.doc.path))) await leave($)
  // Below 110 columns the panel sits above the prompt with room for a few lines, so it starts big there.
  const isNarrow = columns < 110
  await change($, v => ({
    ...v, isNarrow, isNoted: prefs.isNoted ?? false, asking: null, note: null, seek: null, typed: '', isLooking: false,
    screen: v.screen === 'results' ? 'doc' as const : v.screen,
    isFull: (isNarrow ? prefs.isNarrowFull : prefs.isWideFull) ?? isNarrow,
  }))
  if (list === 'home') return home($)
  if (list) await files($, list.query, 'all')
  else if (path !== null && ((await read($, view)).doc?.path !== path || (await hasNews($, path)))) await openFile($, path)
  else if (path !== null) await change($, v => ({ ...v, screen: 'doc' as const, row: null }))
  const since = acts
  await open($, (await read($, view)).isFull)
  await touch($)
  const v = await read($, view)
  if (acts !== since) return
  if (v.screen === 'files' || !v.doc) return pick($, v.files)
  const one = kept.all.get(v.doc.path)
  if (one && v.doc.changes?.length) one.isSeen = true
  await (v.change >= 0 && v.screen === 'doc' ? toChange($, v.change) : land($, v.doc, await read($, spot)))
  // The list of recent files takes a second to make, so it is made before it is asked for.
  if (lists.has('all|')) return
  void helper<{ files: FileRow[] }>($, ['recent', 'all']).then(({ files: found }) => {
    if (found && !lists.has('all|')) lists.set('all|', { files: found, inside: [], of: 0, at: Date.now() })
  }).catch(() => undefined)
}

const HELP = [
  '/peek                 your files, with a search field: type a name, or press the down arrow to choose',
  '/peek budget          the newest file with "budget" in its name, or files that say it',
  '/peek ~/a/b.pdf       that file',
  '/peek that paper      the file named in this chat, or a list to choose from if there are several',
  '/peek my newest essay a file you describe: Claude suggests some to choose from',
  '/peek files           the same list without the field, so that the keys work at once',
  '/peek timer 10        close after 10 idle minutes (or: timer off)',
  '/peek offers off      no line above the prompt when Claude names a file (or: offers on)',
  '/peek suggestions off never send Claude a list of file names (or: suggestions on)',
  '/peek changes off     do not mark what changed in Word files (or: changes on)',
  '',
  'In the panel, / finds, b goes back to where you jumped from and w forward again. Escape takes one step back, then closes.',
].join('\n')

/** What `/peek` answers is for the person alone. A name or a path in it is not put before Claude. */
const reply = (text: string) => ({ text, isTextDisplayOnly: true as const })

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'peek',
      description: 'Quick look at a PDF, Excel, PowerPoint or Word file in a side panel',
      argumentHint: '[file name, path or description] | files | help',
    })
    return next(e)
  })

  on('command.run', { command: 'peek' }, async ($, e) => {
    const args = e.args.trim()
    if (args === 'help' || args === '?') return reply(HELP)
    const time = /^timer(?:\s+(\S+))?$/i.exec(args)
    if (time) {
      const n = time[1]?.toLowerCase() === 'off' ? 0 : Number(time[1])
      if (time[1] === undefined || !Number.isFinite(n) || n < 0 || n > 600) {
        const now = await minutes($)
        return reply(`Auto-close is ${now ? count(now, 'idle minute') : 'off'}. Change it with /peek timer 10, or /peek timer off.`)
      }
      await $.store.set('minutes', n)
      await touch($)
      return reply(n ? `Peek now closes after ${count(n, 'idle minute')}.` : 'Peek now stays open until you close it.')
    }
    const offers = /^offers\s+(on|off)$/i.exec(args)
    if (offers) {
      const isOff = offers[1]!.toLowerCase() === 'off'
      await $.store.set('isOfferOff', isOff)
      if (isOff) await update($, named, now => ({ ...now, isShown: false }))
      return reply(isOff ? 'Peek no longer offers files above the prompt.' : 'Peek offers the files Claude names above the prompt.')
    }
    const suggestions = /^suggestions\s+(on|off)$/i.exec(args)
    if (suggestions) {
      const isOff = suggestions[1]!.toLowerCase() === 'off'
      await $.store.set('isAskOff', isOff)
      if (isOff) stopAsking()
      return reply(isOff ? 'Peek no longer asks Claude which file you mean, and sends it no file names.' : 'Peek asks Claude which file you mean when no file has your words. It sends file names, folders and dates.')
    }
    const changes = /^changes\s+(on|off)$/i.exec(args)
    if (changes) {
      const isOff = changes[1]!.toLowerCase() === 'off'
      await $.store.set('isKeepOff', isOff)
      if (isOff) {
        kept.all.clear()
        linesRead.clear()
        ahead = null
        // What went is still on the page that is open, and in the line above the prompt.
        await change($, v => (v.doc ? { ...v, change: -1, doc: unmarked(v.doc) } : v))
        await update($, named, was => ({ ...was, files: was.files.map(({ changes, ...file }) => file) }))
      }
      return reply(isOff ? 'Peek no longer marks what changed, and has forgotten the earlier versions it held.' : 'Peek marks what changes in the Word files this chat is about, from now on.')
    }
    const isAsking = !isNamed(args) && !(await isAskOff($))
    try {
      if (args === '') {
        await start($, e.presentation.columns, null, 'home')
        return reply('Peek opened.')
      }
      if (args === 'files') {
        await start($, e.presentation.columns, null, { query: '' })
        return reply('Peek opened.')
      }
      const meant = await pointed($, args)
      if (meant?.one) {
        await start($, e.presentation.columns, meant.one.path, null)
        if (meant.files.length > 1) await leadBack($, args)
        return reply(`Peek opened ${meant.one.name}, which was named in this chat.${meant.files.length > 1 ? ' Press b for the others.' : ''}`)
      }
      // A file that has all the words in its name goes before a guess at what they mean.
      const { files: found, error } = meant && !meant.isOpen ? { files: [], error: undefined } : await helper<{ files: FileRow[]; error?: string }>($, ['find', 'all', args])
      if (error) return reply(error)
      if (meant && !found.length) {
        await start($, e.presentation.columns, null, { query: args })
        if (meant.isOpen && !isNamed(args)) void suggest($, args).catch(() => undefined)
        return reply(`Choose one in the panel: these are the files named in this chat.${meant.isOpen && isAsking ? ' None of them has quite those words, so Claude is asked as well.' : ''}`)
      }
      if (!found.length) {
        // Not a name, then: what files say is looked through, and Claude is asked when that finds none. The panel shows how it goes.
        lists.set(`all|${args}`, { files: [], inside: [], of: 0, at: Date.now() })
        await start($, e.presentation.columns, null, { query: args })
        void lookInside($, args).catch(() => undefined)
        return reply(`No file is called that, so peek is looking inside files.${isAsking ? ' If none has those words, Claude suggests some to choose from.' : ''}`)
      }
      lists.set(`all|${args}`, { files: found, inside: [], of: 0, at: Date.now() })
      await start($, e.presentation.columns, found[0]!.path, null)
      // One step back is the list it was picked from.
      if (found.length > 1) await leadBack($, args)
      return reply(found.length > 1 ? `Peek opened the newest of ${found.length} matches. Press b for the others.` : 'Peek opened.')
    } catch (error) {
      return reply(`Could not open that: ${say(error)}`)
    }
  })

  // ---- files named in the chat

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      isWorking = false
      const mine = ++talk
      void (async () => {
        await recheck($)
        const changed = kept.changed()
        kept.next()
        const said = SHOWN.test(e.answer) ? (await helper<{ files: FileRow[] }>($, ['paths'], { text: e.answer })).files ?? [] : []
        for (const file of said) if (file.kind === 'word') void keepAnswered($, file.path).catch(() => undefined)
        // A file only a command named, such as a copy Claude works on, is offered where the answer names it too.
        const news = changed.filter(one => one.isAsked || said.some(file => file.path === one.file.path)).slice(-3).reverse()
        const counted = await Promise.all(news.map(async ({ file }) => {
          const doc = await fetchPart($, file.path, {}, await stampOf($, file.path)).catch(() => null)
          return { ...file, changes: doc?.changes?.length ?? 0 }
        }))
        const found = [...counted, ...said.filter(file => !counted.some(one => one.path === file.path))]
        if (!found.length || mine !== talk) return
        const isOff = (await $.store.get('isOfferOff')) === true
        const { doc } = await read($, view)
        const isSeen = found.length === 1 && doc?.path === found[0]!.path && (await isOpen($))
        await update($, named, () => ({ files: found, isShown: !isOff && !isSeen }))
        if (!isOff && !isSeen) await learnApp($, found[0]!.path)
      })().catch(() => undefined)
    }
    return next(e)
  })

  // Claude changes a Word file with a command or a script of its own, so the words of one are read as soon as anything names it.
  // That takes a tenth of a second, and the command may be the one that changes the file, so it waits for that, but not for long.
  on('tool.call', async ($, e, next) => {
    const reads = keepNamed($, e).catch(() => undefined)
    if (namingWord(e) !== '') await Promise.race([reads, pause($, WAIT_MS)])
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    talk++
    const isFirst = !isWorking
    isWorking = true
    void (async () => {
      if (isFirst) {
        // What the person changed since the last answer is not Claude's doing.
        await recheck($)
        kept.next()
      }
      await keepNamed($, e.text, true)
    })().catch(() => undefined)
    if ((await read($, named)).isShown) await update($, named, now => ({ ...now, isShown: false }))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const now = await read($, named)
    if (!now.isShown || !now.files.length || e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const known = await read($, apps)
    const room = Math.max(12, Math.floor((e.props.bodyColumns - 44) / Math.min(now.files.length, 3)))
    const one = now.files[0]!
    const app = known[endOf(one.path)]
    const hide = () => update($, named, was => ({ ...was, isShown: false }))
    const columns = e.viewport?.columns ?? e.props.bodyColumns
    return (
      <Box columnGap={2} flexWrap="wrap">
        <Text dimColor>Peek at</Text>
        {now.files.slice(0, 3).map((file, k) => (
          <Button key={`peek${k}`} plain onPress={async () => { await hide(); await start($, columns, file.path, null) }}>
            <Text color="claude">{fit(file.name, room)}</Text>{file.changes ? <Text dimColor>{`, ${count(file.changes, 'change')}`}</Text> : false}
          </Button>
        ))}
        {now.files.length > 3 && <Text dimColor>{`and ${now.files.length - 3} more`}</Text>}
        {now.files.length === 1 && <Button key="open" plain dimColor label={app ? `open in ${app}` : 'open'} onPress={async () => { await hide(); await hand($, 'open', one.path) }} />}
        <Button key="hide" plain dimColor role="dismiss" label="hide" onPress={hide} />
      </Box>
    )
  })

  // ---- keys, presses and scrolling

  on('ui.press', async ($, e, next) => {
    void touch($)
    if (e.requestId === PANE) {
      const letter = HOTKEYS[e.element]
      const held = holding()
      if (held && letter !== undefined) {
        held.text += letter
        return { element: e.element }
      }
      if (FIELDS[e.element] && !isTakenBack()) {
        opening = Date.now()
        early = { text: '', isSent: false, at: Date.now() }
      }
    }
    acts++
    return next(e)
  }).catch(($, e, next) => next(e))
  on('ui.key', { component: 'Pane', requestId: PANE, key: TYPED }, async ($, e, next) => {
    const held = holding()
    if (e.ctrl || e.meta) return next(e)
    if (!held && now.asking === null && (e.key === '/' || (e.key === 'g' && now.screen === 'doc'))) opening = Date.now()
    if (!held) return next(e)
    held.text += e.shift ? e.key.toUpperCase() : e.key
    return {}
  })
  on('ui.input', async ($, e, next) => {
    acts++
    void touch($)
    if (e.kind === 'change' && e.requestId === PANE) inField = e.value
    return next(e)
  })
  on('ui.scroll', async ($, e, next) => {
    void touch($)
    if (e.requestId !== PANE || e.origin.kind !== 'person') return next(e)
    acts++
    const isArrow = seat === 'full' && Math.abs(e.by) === 1 && !e.pointer
    if (isArrow && isList && walk($, e.by > 0 ? 1 : -1)) return {}
    if (!isList && Date.now() - turnedAt < 300) return next(e)
    scrolled = { offset: Math.max(0, Math.min(e.offset, e.contentRows - e.bodyRows)), bodyRows: e.bodyRows, contentRows: e.contentRows }
    if (seat === 'full' && isList && !isArrow) {
      // Enter acts on the ring, so there it follows what the person scrolls to.
      followTimer?.cancel()
      followTimer = $.clock.after(250, () => { if (!isRingSeen()) void moveTo($, firstSeen()!.key) })
    }
    seenTimer ??= $.clock.after(100, () => {
      seenTimer = null
      const row = firstSeen()
      if (!row || row.u === 0) return
      remember($)
      void update($, spot, () => ({ u: row.u, k: row.k }))
    })
    return next(e)
  }).catch(($, e, next) => next(e))
  on('ui.focus', async ($, moved, next) => {
    void touch($)
    // In the full window no hook hears the arrow that leaves the field, and the kinds of file stand between it and the list.
    const isOut = moved.requestId === PANE && moved.origin.kind === 'person' && moved.element === 'kind-all' && ring?.startsWith('ask') && isList && rows.length > 0
    const e = isOut ? { ...moved, element: rows[0]!.key } : moved
    if (e.requestId === PANE) {
      ring = e.element ?? null
      const row = isList ? rows.find(one => one.key === ring) : undefined
      if (row) scrolled = null
      if (row && row.u > 0) {
        remember($)
        void update($, spot, () => ({ u: row.u, k: row.k }))
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.key', { component: 'Pane', requestId: PANE, key: ['up', 'down', 'left', 'right', 'return', 'escape', 'space', ' '] }, async ($, e, next) => {
    // Nothing is waited for before a key is answered: see `now`.
    const held = holding()
    if (held && (e.key === 'space' || e.key === ' ' || e.key === 'return')) {
      if (e.key === 'return') held.isSent = true
      else held.text += ' '
      return {}
    }
    acts++
    void touch($)
    const v = now
    if (e.key === 'escape') {
      if (!isAside(v) && !isOpening()) return (escaped = 0), next(e)
      escaped = Date.now()
      void back($).catch(() => undefined)
      return {}
    }
    if (v.asking !== null) {
      // From the field, an arrow goes into the list under the words; from its first row, back up to the field.
      const isField = ring === null || ring.startsWith('ask')
      if (e.key !== 'down' && e.key !== 'up') return next(e)
      if (!rows.length || !isList) return next(e)
      if (isField) return void moveTo($, (firstSeen() ?? rows[0]!).key), {}
      if (e.key === 'up' && ring === rows[0]!.key) return void moveTo($, `ask${v.field}`), {}
      return walk($, e.key === 'down' ? 1 : -1) ? {} : next(e)
    }
    if (e.key === 'return') return isList && rows.length && !isRingSeen() ? (void moveTo($, firstSeen()!.key), {}) : next(e)
    if (e.key === 'space' || e.key === ' ' || e.key === 'down') {
      // At the end of what is loaded, reading goes on into the next page.
      const isEnd = !isList && scrolled !== null && scrolled.offset + scrolled.bodyRows >= scrolled.contentRows
      if (v.screen === 'doc' && v.doc && isEnd && v.doc.to < v.doc.total) return void goTo($, { u: v.doc.to + 1, k: -1 }), {}
      if (e.key !== 'down') return v.screen === 'doc' && !v.doc?.grid ? next({ ...e, action: 'pane:pageDown' }) : next(e)
    }
    if (e.key === 'left' || e.key === 'right') {
      if (v.screen === 'files' || v.screen === 'contents' || v.screen === 'results') return next(e)
      const step = e.key === 'right' ? 1 : -1
      if (v.doc?.grid && v.screen === 'doc') {
        const to = sides?.[step === 1 ? 'after' : 'before']
        if (to !== null && to !== undefined) void change($, now => ({ ...now, left: to }))
      } else void turn($, step)
      return {}
    }
    return walk($, e.key === 'down' ? 1 : -1) ? {} : next(e)
  })

  on('ui.close', async ($, e, next) => {
    if (e.id !== PANE) return next(e)
    if (e.origin.kind === 'person' && Date.now() - escaped < 3000) {
      // The step back has been taken already; this is the same Escape, let through because the Mac was busy.
      // The engine has given the keyboard to the prompt by then, so the panel takes it again.
      escaped = 0
      void pause($, 80).then(() => open($, now.isFull)).then(() => (ring === null ? undefined : moveTo($, ring))).catch(() => undefined)
      return { value: undefined }
    }
    if (e.origin.kind === 'person' && (isOpening() || (now.asking !== null && isAside(now) && Date.now() - now.field < 3000))) {
      // An Escape right behind the key that asked for a field, whose own hook never got to run: it takes the field back.
      escaped = Date.now()
      void back($).then(() => open($, now.isFull)).then(() => (ring === null ? undefined : moveTo($, ring))).then(() => { escaped = 0 }).catch(() => undefined)
      return { value: undefined }
    }
    if (e.origin.kind === 'person' && seat === 'full' && isAside(now)) {
      $.clock.after(250, () => void open($, false).then(() => back($)))
      return { value: undefined }
    }
    await tidy($)
    return next(e)
  }).catch(($, e, next) => next(e))

  // ---- drawing

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const v = await read($, view)
    const way = await read($, trail)
    if (now === EMPTY) now = v
    behind = way.past.length
    const { bodyColumns } = e.props
    const { bodyRows } = e.props.scroll
    if (drawnAs !== drawingOf(v)) [drawnAs, drawnAt] = [drawingOf(v), Date.now()]
    drawnTurn = v.turn
    seat = e.props.placement
    const doc = v.screen === 'files' ? null : v.doc
    // Words keep to a width that is easy to read, in the middle of the panel; a sheet takes all there is.
    // Right of either, room for the scrollbar.
    const isWide = doc?.grid !== undefined && v.screen === 'doc'
    lastColumns = bodyColumns
    below = 0
    const isPaper = v.screen === 'doc' && (doc?.kind === 'word' || doc?.kind === 'pdf')
    const frame = Math.max(20, isWide ? sheetRoom(bodyColumns) + 1 : Math.min(MEASURE + (isPaper ? 4 : 0), bodyColumns - 6))
    const margin = isWide ? 0 : Math.max(0, Math.floor((bodyColumns - 4 - frame) / 2))
    const wide = frame + 1
    const page = paper(frame)
    const width = isPaper ? page.width : frame

    /** The line under the heading, filled as far as the person has read. */
    const rule = (part = 0) => {
      const done = Math.max(0, Math.min(wide, Math.round(wide * part)))
      return <Text dimColor><Text color="claude" dimColor={false}>{'\u2501'.repeat(done)}</Text>{'\u2500'.repeat(wide - done)}</Text>
    }
    const top = (name: string, facts: string) => (
      <Box gap={2}>
        <Box width={Math.max(10, wide - cells(facts) - 2)}><Text bold wrap="truncate-middle">{name}</Text></Box>
        <Text dimColor>{facts}</Text>
      </Box>
    )
    const says = v.note !== null && <Box width={wide}><Text color="warning">{v.note}</Text></Box>
    // The engine counts the buttons and fields from the top to know which has the keyboard. The page gives way to its matches
    // while words are typed, so a field stands above every button, or the next letter would press one of them.
    const field = (label: string, placeholder: string, does: string, onInput?: (text: string) => void) => (
      <Box key="field" width={wide}>
        <Input key={`ask${v.field}`} label={label} placeholder={placeholder} submitLabel={does} autoFocus {...(v.preset ? { value: v.preset } : {})} {...(onInput ? { onInput } : {})} onSubmit={text => answer($, text)} />
      </Box>
    )
    const looking = (text: string) => v.isLooking && <Text dimColor>{text}</Text>
    const [last1, next1] = [way.past[way.past.length - 1], way.ahead[way.ahead.length - 1]]
    /** Where the last jump started, and, after a step back, the way forward again. */
    const paths = [
      last1 && <Button key="back" plain hotkey="b" label={`back to ${nameOfStop(last1, v.screen === 'files' ? null : v.doc)}`} onPress={() => go($, -1)} />,
      next1 && <Button key="forward" plain hotkey="w" label={`forward to ${nameOfStop(next1, v.screen === 'files' ? null : v.doc)}`} onPress={() => go($, 1)} />,
    ]
    const closer = <Button key="close" plain hotkey="x" label="close" onPress={() => shut($)} />
    const size = (
      <Button
        key="size" plain hotkey="m" label={seat === 'full' ? 'smaller' : 'bigger'}
        onPress={async () => {
          const isFull = seat !== 'full'
          await change($, now => ({ ...now, isFull }))
          await $.store.set('prefs', { ...(await readPrefs($)), [v.isNarrow ? 'isNarrowFull' : 'isWideFull']: isFull })
          await open($, isFull)
        }}
      />
    )

    // ---- the list of files

    if (!doc) {
      const said = await read($, named)
      const { picks, inChat, last, rest, inside, all: list } = listed(v, said)
      const gap = bodyRows >= list.length * 3 + 8 ? 1 : 0
      const words = v.asking === 'name' ? v.typed : v.query
      const inChatName = inChat.length > 0 ? 'Named in this chat' : null
      const restName = rest.length === 0 ? null : list.length === rest.length ? null : words ? 'By name' : 'Recent'
      const picksName = picks.length > 0 ? 'Claude suggests' : null
      const insideName = inside.length > 0 ? `With "${fit(v.query, 32)}" inside${v.insideOf > inside.length ? `, newest ${inside.length} of about ${v.insideOf.toLocaleString('en')}` : ''}` : null
      const groups = [[picksName, picks], [inChatName, inChat], [last.length > 0 ? 'Last opened' : null, last], [restName, rest], [insideName, inside]] as const
      isList = true
      rows = []
      let down = 0
      for (const [name, group] of groups) {
        if (name !== null) down += 1 + gap
        for (const file of group) {
          const height = file.said || file.why ? 3 : 2
          rows.push({ key: `f${rows.length}`, u: 0, k: rows.length, top: down, height })
          down += height + gap
        }
      }
      const known = await read($, apps)
      const chosen = () => list[Number(/^f(\d+)$/.exec(ring ?? '')?.[1] ?? 0)]
      const entry = (file: FileRow, k: number) => (
        <Button key={`f${k}`} plain label={file.name} onPress={() => choose($, file)}>
          <Box flexDirection="column" width={width}>
            <Text bold wrap="truncate-middle">{bare(file.name)}</Text>
            <Box gap={2}>
              <Box width={10} flexShrink={0}><Text color="suggestion">{KINDS[file.kind]}</Text></Box>
              <Box width={12} flexShrink={0}><Text dimColor>{file.age}</Text></Box>
              <Box width={Math.max(8, width - 26)}><Text dimColor wrap="truncate-start">{file.folder}</Text></Box>
            </Box>
            {file.why ? <Text wrap="truncate-end">{file.why}</Text> : false}
            {file.said && !file.why && (
              <Text wrap="truncate-end">
                <Text dimColor>{`${count(file.matches ?? 1, 'match')}  `}</Text>{file.said[0]}<Text inverse>{file.said[1]}</Text>{file.said[2]}
              </Text>
            )}
          </Box>
        </Button>
      )
      return (
        <Box flexDirection="column" paddingLeft={margin}>
          {top(words ? `Files matching "${words}"` : 'Recent files', v.isLooking && words === '' ? 'looking' : '')}
          {v.asking === 'name' && field('Search', 'name, words inside, path, or what it is', v.typed === '' ? 'go to the list' : 'look inside files too', text => naming($, text))}
          <Box columnGap={2} flexWrap="wrap">
            {FILTERS.map(([kind, label], k) => (
              <Button key={`kind-${kind}`} plain hotkey={String(k + 1)} label={label} dimColor={v.filter !== kind} onPress={async () => pick($, await files($, v.query, kind))} />
            ))}
          </Box>
          {rule()}
          <Box flexDirection="column" overflowY="scroll" paddingRight={3} rowGap={gap}>
            {groups.map(([name, group]) => [name !== null && <Text dimColor>{name}</Text>, ...group.map(file => entry(file, list.indexOf(file)))])}
          </Box>
          {says}
          {looking(v.asking === 'name' || words === '' ? 'Looking...' : 'Looking inside files too...')}
          {v.isAsked && <Text dimColor>Asking Claude which files that may be...</Text>}
          {rule()}
          <Box columnGap={2} flexWrap="wrap">
            <Button key="name" plain hotkey="/" label="find a file" onPress={() => ask($, 'name')} />
            {v.query !== '' && <Button key="all" plain hotkey="f" label="recent files" onPress={async () => { await leave($); await pick($, await files($, '')) }} />}
            {v.query !== '' && !v.isAsked && !lists.get(`${v.filter}|${v.query}`)?.picks && !isPath(v.query) && <Button key="ask" plain hotkey="s" label="ask Claude" onPress={() => suggest($, v.query)} />}
            <Button key="open" plain hotkey="o" label="open in its app" onPress={() => { const file = chosen(); if (file) return hand($, 'open', file.path) }} />
            <Button key="reveal" plain hotkey="r" label="show in Finder" onPress={() => { const file = chosen(); if (file) return hand($, 'reveal', file.path) }} />
            {paths}
            {size}
            {closer}
          </Box>
        </Box>
      )
    }

    // ---- a file: what it is and what to do with it, on top

    const here = await read($, spot)
    const app = (await read($, apps))[endOf(doc.path)]
    const grid = doc.grid
    const sheetName = grid?.sheets[grid.at - 1]?.name ?? ''
    const where = grid ? `sheet ${grid.at} of ${grid.sheets.length}` : `${doc.unit} ${here.u} of ${doc.total}`
    const facts = [KINDS[doc.kind], doc.size, ...(doc.facts ? [doc.facts] : []), doc.age].join(', ')
    // White above and under the words: a PDF's many pages have less, so that more of each shows.
    const pad = !isPaper ? 0 : doc.kind === 'word' ? 2 : 1
    const drawn = grid ? null : arrange(doc, width, v.isNoted, pad, v.isMarked)
    const last = drawn?.rows[drawn.rows.length - 1]
    const at = drawn?.rows.find(row => row.u === here.u && row.k === here.k)
    const part = grid
      ? (grid.rowsTotal ? (v.screen === 'doc' ? Math.max(here.k, 1) : grid.from) / grid.rowsTotal : 0)
      : doc.total > 1 ? here.u / doc.total : last && at ? Math.min(1, (at.top + bodyRows - 9) / (last.top + last.height)) : 0
    const isRoomy = bodyRows >= 20
    const findField = field('Find', grid ? 'words or figures in any sheet' : 'words in this file', 'go to the first', text => typing($, text))
    const asked = v.asking === 'find' ? findField
      : v.asking === 'goto' ? field(grid ? 'Row' : `Go to ${doc.unit}`, grid ? 'its number' : `1 to ${doc.total}`, 'go') : false
    const head = (
      <Box flexDirection="column">
        {top(doc.name, where)}
        {asked}
        {isRoomy && (
          <Box gap={2}>
            <Box width={Math.max(10, wide - cells(facts) - 2)}><Text dimColor wrap="truncate-start">{doc.folder}</Text></Box>
            <Text dimColor>{fit(facts, wide - 12)}</Text>
          </Box>
        )}
        <Box columnGap={2} flexWrap="wrap">
          <Button key="open" plain hotkey="o" label={app ? `open in ${app}` : 'open'} onPress={() => hand($, 'open', doc.path)} />
          <Button key="look" plain hotkey="v" label="Quick Look" onPress={() => look($, doc.path)} />
          <Button key="reveal" plain hotkey="r" label="show in Finder" onPress={() => hand($, 'reveal', doc.path)} />
          <Button
            key="copy" plain hotkey="y" label="copy path"
            onPress={async press => {
              const { isCopied } = await $.ui.copy({ text: doc.path, surface: press.surface })
              $.ui.toast(isCopied ? 'Path copied.' : 'The path could not be copied.')
            }}
          />
        </Box>
        {rule(part)}
      </Box>
    )

    // ---- its contents

    if (v.screen === 'contents') {
      const list = contents(doc)
      const least = Math.min(...list.map(one => one.level), 9)
      isList = true
      rows = list.map((_, k) => ({ key: `c${k}`, u: 0, k, top: k, height: 1 }))
      const word = grid ? 'sheets' : doc.unit === 'slide' ? 'slides' : 'headings'
      return (
        <Box flexDirection="column" paddingLeft={margin}>
          {top(doc.name, `${list.length} ${word}`)}
          {rule()}
          <Box flexDirection="column" overflowY="scroll" paddingRight={3}>
            {list.length === 0 && <Text dimColor>This file has no headings.</Text>}
            {list.map((one, k) => (
              <Button key={`c${k}`} plain label={one.text.slice(0, 80) || 'heading'} onPress={async () => { await leave($); await goTo($, one, doc.kind === 'pdf' ? one.text : undefined) }}>
                <Box paddingLeft={3 * (one.level - least)} width={width} gap={2}>
                  <Box flexGrow={1}><Text bold={one.level === least && doc.unit !== 'slide'} wrap="truncate-end">{one.text}</Text></Box>
                  {doc.unit === 'page' && <Text dimColor>{String(one.u)}</Text>}
                </Box>
              </Button>
            ))}
          </Box>
          {rule()}
          <Box columnGap={2} flexWrap="wrap">
            <Text dimColor>Enter goes there</Text>
            <Button key="back" plain hotkey="b" label="back" onPress={() => back($)} />
            {closer}
          </Box>
        </Box>
      )
    }

    // ---- the matches of a search, on one list

    if (v.screen === 'results' && v.seek) {
      const seek = v.seek
      const isTyping = v.asking === 'find'
      const from = isTyping ? 0 : Math.max(0, Math.min(seek.at - LISTED / 2, seek.hits.length - LISTED))
      const list = seek.hits.slice(from, from + LISTED)
      const placeOf = (hit: Hit) => (grid ? `${grid.sheets.length > 1 ? `${fit(grid.sheets[hit.u - 1]?.name ?? '', 12)} ` : ''}${hit.r}` : `${doc.unit} ${hit.u}`)
      const side = Math.min(20, Math.max(7, ...list.map(hit => cells(placeOf(hit)))))
      const room = width - side - 2
      isList = true
      rows = []
      let down = 0
      list.forEach((hit, k) => {
        const height = Math.min(2, wrapped(hit.pre + hit.hit + hit.post, room))
        rows.push({ key: `h${from + k}`, u: 0, k, top: down, height })
        down += height
      })
      const units = grid ? 'sheet' : doc.unit
      const isPart = list.length < seek.total
      return (
        <Box flexDirection="column" paddingLeft={margin}>
          {top(doc.name, seek.total === 0 ? 'no matches' : `${count(seek.total, 'match')}${(grid ? grid.sheets.length : doc.total) > 1 ? ` ${units === 'page' || units === 'slide' ? 'on' : 'in'} ${count(seek.held, units)}` : ''}`)}
          {isTyping && findField}
          {rule()}
          <Box flexDirection="column" overflowY="scroll" paddingRight={3}>
            {list.length === 0 && <Text dimColor>{`"${fit(seek.text, 50)}" is not in this file.`}</Text>}
            {list.map((hit, k) => (
              <Button key={`h${from + k}`} plain label={`${placeOf(hit)}: ${hit.hit}`} onPress={() => toMatch($, seek, from + k, isTyping)}>
                <Box width={width} gap={2}>
                  <Box width={side} flexShrink={0}><Text color="suggestion">{placeOf(hit)}</Text></Box>
                  <Box width={room} height={Math.min(2, wrapped(hit.pre + hit.hit + hit.post, room))}><Text>{hit.pre}<Text inverse>{hit.hit}</Text>{hit.post}</Text></Box>
                </Box>
              </Button>
            ))}
          </Box>
          {isPart && <Text dimColor>{from === 0 ? `These are the first ${list.length}. A longer word narrows it down.` : `These are ${from + 1} to ${from + list.length}.`}</Text>}
          {rule()}
          {says}
          {looking('Searching...')}
          <Box columnGap={2} flexWrap="wrap">
            <Text dimColor>{isTyping ? 'Down and Enter pick one, Escape goes back to the page' : 'Enter goes there'}</Text>
            {!isTyping && <Button key="search" plain hotkey="/" label="find something else" onPress={() => ask($, 'find')} />}
            {!isTyping && <Button key="aside" plain hotkey="b" label="back to the page" onPress={() => back($)} />}
            {closer}
          </Box>
        </Box>
      )
    }

    // ---- what both a sheet and a page have at the foot

    const step = doc.unit
    const isMany = grid ? grid.sheets.filter(one => !one.hidden).length > 1 : doc.total > 1
    const search = v.search
    const hits = v.asking === null && search !== null && (() => {
      const hit = search.hits[search.at]
      const place = `${grid ? `row ${hit?.r}` : `${doc.unit} ${hit?.u}`}, ${(search.at + 1).toLocaleString('en')} of ${count(search.total, 'match')}`
      return (
        <Box columnGap={2} flexWrap="wrap">
          <Text color="warning">{`"${fit(search.text, 30)}"  ${place}`}</Text>
          <Button key="hit-next" plain hotkey="n" label="next" onPress={() => toHit($, 1)} />
          <Button key="hit-prev" plain hotkey="p" label="previous" onPress={() => toHit($, -1)} />
          {search.total > 1 && <Button key="hit-all" plain hotkey="a" label="all" onPress={() => listAll($)} />}
          <Button key="hit-end" plain hotkey="e" label="end" onPress={() => endSearch($)} />
        </Box>
      )
    })()
    // Under all the other buttons: the panel may come to it by itself, and a button put in above the one in focus would move the focus.
    const news = doc.changes?.length ?? 0
    const edits = news > 0 && v.asking === null && search === null && (
      <Box columnGap={2} flexWrap="wrap">
        {v.isMarked && <Text color="warning">{v.change >= 0 ? `change ${v.change + 1} of ${news}` : count(news, 'change')}</Text>}
        {v.isMarked && <Button key="change-next" plain hotkey="n" label="next" onPress={() => stepChange($, 1)} />}
        {v.isMarked && news > 1 && <Button key="change-prev" plain hotkey="p" label="previous" onPress={() => stepChange($, -1)} />}
        <Button key="marks" plain hotkey="d" label={v.isMarked ? 'hide changes' : `show ${count(news, 'change')}`} onPress={() => mark($, !v.isMarked)} />
      </Box>
    )
    const contentsLabel = grid ? 'sheets' : doc.unit === 'slide' ? 'slides' : 'contents'
    const foot = (extra: RenderChildren = null) => {
      const panel = [
        <Button key="files" plain hotkey="f" label="files" onPress={async () => { await leave($); await pick($, await files($, ''), doc.path) }} />,
        ...paths, size, closer, extra,
      ]
      return (
      <Box flexDirection="column">
        <Box columnGap={2} flexWrap="wrap">
          {isMany && <Button key="next" plain hotkey="j" label={`next ${step}`} autoFocus onPress={() => turn($, 1)} />}
          {isMany && <Button key="prev" plain hotkey="k" label="previous" onPress={() => turn($, -1)} />}
          <Button key="search" plain hotkey="/" label="find" onPress={() => ask($, 'find')} />
          {(grid ? grid.rowsTotal > 50 : doc.total > 1) && <Button key="goto" plain hotkey="g" label={grid ? 'go to row' : 'go to'} onPress={() => ask($, 'goto')} />}
          {(isMany || contents(doc).length > 1) && (
            <Button
              key="contents" plain hotkey="h" label={contentsLabel}
              onPress={async () => {
                const list = contents(doc)
                await change($, now => ({ ...now, screen: 'contents' as const, note: null }))
                const near = list.reduce((best, one, k) => (one.u < here.u || (one.u === here.u && one.k <= Math.max(0, here.k)) ? k : best), 0)
                await moveTo($, `c${near}`)
              }}
            />
          )}
          {doc.noted > 0 && (
            <Button
              key="notes" plain hotkey="c" label={`${v.isNoted ? 'hide' : 'show'} ${doc.kind === 'slides' ? 'notes' : 'comments'}`}
              onPress={async () => {
                await change($, now => ({ ...now, isNoted: !now.isNoted }))
                await $.store.set('prefs', { ...(await readPrefs($)), isNoted: !v.isNoted })
                await land($, doc, here)
              }}
            />
          )}
          {!isRoomy && panel}
        </Box>
        {isRoomy && <Box columnGap={2} flexWrap="wrap">{panel}</Box>}
      </Box>
      )
    }

    // ---- a sheet, and one row of it as a card

    if (grid) {
      const row = v.screen === 'row' ? grid.rows.find(one => one.r === v.row) : undefined
      if (row) {
        const names = row.cells.map(cell => nameOf(grid, cell[0]))
        const label = Math.min(26, Math.max(6, ...names.map(cells)))
        const room = width - label - 2
        isList = false
        rows = []
        return (
          <Box flexDirection="column" paddingLeft={margin}>
            {top(`${sheetName}, row ${row.r}`, doc.name.length < 40 ? doc.name : '')}
            {rule()}
            <Box flexDirection="column" overflowY="scroll" paddingRight={3} rowGap={row.cells.some(cell => wrapped(cell[1], room) > 1) ? 1 : 0}>
              {row.cells.map((cell, k) => (
                <Box gap={2}>
                  <Box width={label} flexShrink={0}><Text dimColor>{fit(names[k]!, label)}</Text></Box>
                  <Box width={room} flexDirection="column">
                    <Text {...(cell[2] === 'e' ? { color: 'error' as const } : {})}>
                      {marked({ text: cell[1], spans: [{ t: cell[1] }] }, search?.text ?? '').map(piece => <Text {...(piece.hit ? { inverse: true } : {})}>{piece.t}</Text>)}
                    </Text>
                    {cell[3] !== null && cell[3] !== cell[1] && <Text dimColor>{cell[3]}</Text>}
                  </Box>
                </Box>
              ))}
            </Box>
            {rule()}
            <Box columnGap={2} flexWrap="wrap">
              <Button key="row-next" plain hotkey="j" label="next row" autoFocus onPress={() => turn($, 1)} />
              <Button key="row-prev" plain hotkey="k" label="previous" onPress={() => turn($, -1)} />
              <Button key="row-back" plain hotkey="b" label="back to the sheet" onPress={() => back($)} />
              {closer}
            </Box>
          </Box>
        )
      }
      const sheet = layout(grid, v.left, sheetRoom(bodyColumns))
      sides = { before: sheet.before, after: sheet.after }
      isList = true
      rows = []
      let down = 0
      grid.rows.forEach((one, n) => {
        // A gap in the numbers is a blank row in the file: it shows as one.
        if (n > 0 && one.r > grid.rows[n - 1]!.r + 1) down += 1
        rows.push({ key: `r${one.r}`, u: grid.at, k: grid.from + n, top: down, height: 1 })
        down += 1
      })
      const want = search?.text ?? ''
      const bar = ' '.repeat(sheet.gutter)
      const lettersRow = sheet.shown.map((column, k) => {
        const name = letterOf(column.c)
        const last = k === sheet.shown.length - 1
        return column.isRight ? name.padStart(column.width) + (last ? '' : '  ') : last ? name : name.padEnd(column.width + 2)
      }).join('')
      const pieces = (one: (typeof grid.rows)[number]) => lineOf(one, sheet, want).map(piece => (
        <Text {...(piece.hit ? { inverse: true } : {})} {...(piece.error ? { color: 'error' as const } : {})}>{piece.t}</Text>
      ))
      const isLong = grid.rowsTotal > grid.rows.length
      return (
        <Box flexDirection="column">
          {head}
          {isMany && (
            <Box columnGap={2}>
              <Text wrap="truncate-end">
                {grid.sheets.map((one, k) => (one.hidden && k !== grid.at - 1 ? null : (
                  <Text {...(k === grid.at - 1 ? { bold: true, color: 'claude' as const } : { dimColor: true })}>{`${one.name}   `}</Text>
                )))}
              </Text>
            </Box>
          )}
          {doc.warn !== null && <Text dimColor>{doc.warn}</Text>}
          {sheet.shown.length > 0 && <Text dimColor wrap="truncate-end">{` ${bar}  ${lettersRow}`}</Text>}
          {grid.head.slice(isRoomy ? 0 : -1).map(one => (
            <Text wrap="truncate-end"><Text dimColor>{` ${String(one.r).padStart(sheet.gutter)}  `}</Text><Text bold>{pieces(one)}</Text></Text>
          ))}
          <Box flexDirection="column" overflowY="scroll" paddingRight={3}>
            {grid.rows.map((one, n) => (
              <Box marginTop={n > 0 && one.r > grid.rows[n - 1]!.r + 1 ? 1 : 0}>
                <Button key={`r${one.r}`} plain label={`row ${one.r}`} onPress={() => change($, now => ({ ...now, screen: 'row' as const, row: one.r })).then(() => moveTo($, 'row-next'))}>
                  <Box width={width}>
                    <Text wrap="truncate-end"><Text dimColor>{`${String(one.r).padStart(sheet.gutter)}  `}</Text>{pieces(one)}</Text>
                  </Box>
                </Button>
              </Box>
            ))}
          </Box>
          {rule()}
          {(isLong || sheet.before !== null || sheet.after !== null) && (
            <Box columnGap={2} flexWrap="wrap">
              {isLong && <Text dimColor>{`rows ${grid.from.toLocaleString('en')} to ${grid.to.toLocaleString('en')} of ${grid.rowsTotal.toLocaleString('en')}`}</Text>}
              {grid.to < grid.rowsTotal && <Button key="rows-next" plain hotkey="]" label="more" onPress={() => moreRows($, 1)} />}
              {grid.from > 1 && <Button key="rows-prev" plain hotkey="[" label="before" onPress={() => moreRows($, -1)} />}
              {sheet.after !== null && <Button key="right" plain hotkey="." label={`${count(sheet.hiddenAfter, 'more column')}`} onPress={() => change($, now => ({ ...now, left: sheet.after! }))} />}
              {sheet.before !== null && <Button key="left" plain hotkey="," label="back" onPress={() => change($, now => ({ ...now, left: sheet.before! }))} />}
            </Box>
          )}
          {hits}
          {says}
          {looking('Searching...')}
          {foot(isRoomy && grid.rows.length > 0 ? <Text dimColor>Enter shows a whole row</Text> : null)}
        </Box>
      )
    }

    // ---- pages, slides and sections

    isList = false
    rows = drawn!.rows
    const want = search?.text ?? ''
    const lead = search?.on
    /** A match is inverted, and the one in view is in the accent color too. */
    const lit = (hit: number | undefined, block: Block, noted: number) =>
      hit === undefined ? {} : lead && lead.u === block.u && lead.k === block.k && lead.nth === hit && lead.note === noted ? { inverse: true as const, bold: true as const, color: 'claude' as const } : { inverse: true as const }
    const colorsAt = (at: Spot, side: 0 | 1 | -1) => (v.change >= 0 && changeAt(doc.changes ?? [], at, side) === v.change ? EDIT : PALE)
    const words = (item: Placed) => {
      const { block } = item
      const colors = colorsAt(block, 0)
      const isHead = block.kind === 'title' || block.kind === 'h1'
      const isSub = /^h[2-9]$/.test(block.kind)
      const look = {
        ...(isPaper ? { color: PAGE.ink } : isHead ? { color: 'claude' as const } : {}),
        ...(isHead || isSub ? { bold: true } : {}),
        ...(block.kind === 'info' ? { dimColor: true, italic: true } : isSub && doc.kind === 'word' ? { italic: true } : {}),
      }
      const noted = tag(block, v.isNoted)
      const pieces = [
        ...(item.label === '' ? [] : [{ t: item.label, look: { dimColor: true } }]),
        ...edited(marked(block, want).map(s => ({ t: s.t, look: { ...(s.b ? { bold: true } : {}), ...(s.i ? { italic: true } : {}), ...lit(s.hit, block, -1) } })), v.isMarked ? block.diff : undefined)
          .map(one => ({ t: one.t, look: { ...('look' in one ? one.look : {}), ...(one.edit ? colors[one.edit] : {}) } })),
        ...(noted === '' ? [] : [{ t: ' ', look: {} }, { t: noted.slice(1), look: { ...NOTE, bold: false, italic: false } }]),
      ]
      const line = (some: typeof pieces) => <Text {...look}>{some.map(one => <Text {...one.look}>{one.t}</Text>)}</Text>
      return (
        <Box paddingLeft={item.indent}>
          {item.mark !== '' && <Box width={item.mark.length} flexShrink={0}><Text color={isPaper ? PAGE.ink : 'claude'}>{item.mark}</Text></Box>}
          {block.align === undefined ? <Box width={item.width}>{line(pieces)}</Box> : (
            <Box flexDirection="column" width={item.width} alignItems={block.align === 'center' ? 'center' : 'flex-end'}>
              {broken(pieces.map(one => one.t).join(''), item.width).map(([from, to]) => (from < to ? line(between(pieces, from, to)) : <Text> </Text>))}
            </Box>
          )}
        </Box>
      )
    }
    const said = (block: Block) => v.isNoted && block.notes.map((one, n) => (
      <Box marginTop={1} paddingLeft={2} width={isPaper ? width - 2 : wide}>
        <Text dimColor>
          {isPaper ? <Text {...NOTE} dimColor={false}>{`\u00a0${one.who}\u00a0`}</Text> : <Text color="suggestion">{`${one.who}: `}</Text>}
          {isPaper && ' '}
          {marked({ text: one.text, spans: [{ t: one.text }] }, want).map(s => <Text {...lit(s.hit, block, n)}>{s.t}</Text>)}
        </Text>
      </Box>
    ))
    const more = doc.to < doc.total ? doc.to + 1 : null
    const nameOfUnit = (u: number) => `${doc.unit} ${u}${doc.hidden?.includes(u) ? ', hidden' : ''}`
    const piece = (one: Exclude<Drawn, { kind: 'unit' }>) => {
      if (one.kind === 'cut') {
        return (
          <Box key={one.key} marginTop={one.gap} paddingLeft={one.indent}>
            <Box width={one.width}>{one.isGone ? <Text color={PAGE.ink} {...colorsAt(one.at, one.at.in)[-1]}>{one.text}</Text> : <Text dimColor>{one.text}</Text>}</Box>
          </Box>
        )
      }
      if (one.kind === 'para') return <Box key={keyOf(one.item.block)} flexDirection="column" marginTop={one.gap}>{words(one.item)}{said(one.item.block)}</Box>
      const items = one.cells.flatMap(cell => cell.items)
      return (
        <Box key={one.key} flexDirection="column" marginTop={one.gap}>
          <Box gap={2}>
            {one.cells.map(cell => <Box flexDirection="column" width={cell.width} flexShrink={0}>{cell.items.map(words)}</Box>)}
          </Box>
          {one.isHead && <Text dimColor>{one.cells.map(cell => '\u2500'.repeat(cell.width)).join('  ')}</Text>}
          {items.map(item => said(item.block))}
        </Box>
      )
    }
    /** The pages at hand, each with the row of desk that names it; a Word file has no pages of its own, and is one. */
    const pages: { unit: Extract<Drawn, { kind: 'unit' }> | null; held: Exclude<Drawn, { kind: 'unit' }>[] }[] = []
    for (const one of drawn!.blocks) {
      if (one.kind === 'unit') pages.push({ unit: one, held: [] })
      else if (pages.length) pages[pages.length - 1]!.held.push(one)
      else pages.push({ unit: null, held: [one] })
    }
    below = isPaper ? pad + (more === null ? 1 : 2) : more === null ? 0 : 3
    const goOn = more !== null && <Button key="more" plain label={`Go on to ${doc.unit} ${more}`} onPress={() => goTo($, { u: more, k: -1 })} />
    return (
      <Box flexDirection="column" paddingLeft={margin}>
        {head}
        {doc.warn !== null && <Text color="warning">{doc.warn}</Text>}
        {isPaper ? (
          <Box flexDirection="column" overflowY="scroll" paddingRight={3} width={wide} backgroundColor={PAGE.desk}>
            {pages.map(({ unit, held }) => [
              unit !== null && <Box key={`u${unit.u}`} marginTop={unit.gap} paddingLeft={page.desk}><Text dimColor>{nameOfUnit(unit.u)}</Text></Box>,
              <Box marginTop={unit === null ? 1 : 0} paddingLeft={page.desk}>
                <Box flexDirection="column" flexShrink={0} width={page.page} paddingX={page.side} paddingY={pad} backgroundColor={PAGE.paper}>{held.map(piece)}</Box>
              </Box>,
            ])}
            <Box marginTop={1} paddingLeft={page.desk}>{goOn}</Box>
          </Box>
        ) : (
          <Box flexDirection="column" overflowY="scroll" paddingRight={3}>
            {drawn!.blocks.map(one => {
              if (one.kind !== 'unit') return piece(one)
              const label = nameOfUnit(one.u)
              return <Box key={`u${one.u}`} marginTop={one.gap}><Text dimColor>{`\u2500\u2500 ${label} ${'\u2500'.repeat(Math.max(2, width - label.length - 4))}`}</Text></Box>
            })}
            {goOn && <Box marginTop={2}>{goOn}</Box>}
          </Box>
        )}
        {rule()}
        {hits}
        {says}
        {looking('Searching...')}
        {foot()}
        {edits}
      </Box>
    )
  })
}

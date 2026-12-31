import type { Block, Change, Cut, Doc, Entry, Hit, Span } from '../types'

/** The widest line of text: longer ones are hard to follow from one row to the next. */
export const MEASURE = 76

const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\ud83c-\ud83e][\udc00-\udfff]|[\ud840-\ud87f][\udc00-\udfff]/g
const NONE = /[\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u064b-\u065f\u20d0-\u20ff\ufe00-\ufe0f\u200c\u200d]/g
const PLAIN = /^[\x20-\x7e]*$/

/** Terminal cells a text takes: Chinese, Japanese and Korean take two each, combining marks none. */
export function cells(text: string): number {
  if (PLAIN.test(text)) return text.length
  let n = 0
  for (const char of text.replace(NONE, '')) n += char.length === 2 || new RegExp(WIDE.source).test(char) ? 2 : 1
  return n
}

/** The text cut to a width, ending in an ellipsis where something is lost. */
export function fit(text: string, width: number): string {
  if (cells(text) <= width) return text
  let out = ''
  let used = 0
  for (const char of text) {
    const size = cells(char)
    if (used + size > width - 1) break
    out += char
    used += size
  }
  return `${out.trimEnd()}\u2026`
}

export const pad = (text: string, width: number, isRight = false) => {
  const gap = ' '.repeat(Math.max(0, width - cells(text)))
  return isRight ? gap + text : text + gap
}

/** Lower case with straight quotes and plain dashes, the same length as the text so positions still match. */
export function plain(text: string): string {
  const flat = text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2014]/g, '-').replace(/\s/g, ' ')
  const low = flat.toLowerCase()
  return low.length === text.length ? low : flat
}

export const has = (text: string, want: string) => want !== '' && plain(text).includes(plain(want))

/** The paragraph's spans, cut so that each match of `want` stands alone and carries its number, from 1. */
export function marked(block: Pick<Block, 'text' | 'spans'>, want: string): (Span & { hit?: number })[] {
  if (!has(block.text, want)) return block.spans
  const text = plain(block.text)
  const word = plain(want)
  const cuts: [number, number][] = []
  for (let from = text.indexOf(word); from >= 0; from = text.indexOf(word, from + word.length)) cuts.push([from, from + word.length])
  const out: (Span & { hit?: number })[] = []
  let start = 0
  // Matches and spans are both in order, so each is gone through once: a file may hold many thousands of either.
  let next = 0
  for (const span of block.spans) {
    const end = start + span.t.length
    let pos = start
    while (next < cuts.length && cuts[next]![1] <= start) next += 1
    for (let n = next; n < cuts.length && cuts[n]![0] < end; n += 1) {
      const [a, b] = cuts[n]!
      if (a > pos) out.push({ ...span, t: block.text.slice(pos, a) })
      out.push({ ...span, t: block.text.slice(Math.max(a, pos), Math.min(b, end)), hit: n + 1 })
      pos = Math.min(b, end)
    }
    if (pos < end) out.push({ ...span, t: block.text.slice(pos, end) })
    start = end
  }
  return out
}

/** Where a match stands among the paragraphs at hand. The search reads the page whole and the panel reads it by paragraphs, so the words around it decide. */
export function locate(doc: Doc, hit: Hit, want: string): { block: Block; nth: number; note: number } | null {
  const word = plain(want).replace(/ +/g, ' ')
  const bare = (text: string) => plain(text).replace(/[^\p{L}\p{N}]+/gu, '')
  const all: { at: number; block: Block; nth: number; note: number; pre: string; post: string }[] = []
  const look = (block: Block, text: string, note: number) => {
    const low = plain(text)
    let nth = 0
    for (let at = low.indexOf(word); at >= 0; at = low.indexOf(word, at + word.length)) {
      all.push({ at: all.length, block, nth: (nth += 1), note, pre: bare(low.slice(Math.max(0, at - 30), at)), post: bare(low.slice(at + word.length, at + word.length + 30)) })
    }
  }
  const blocks = doc.blocks.filter(block => block.u === hit.u)
  for (const block of blocks) look(block, block.text, -1)
  for (const block of blocks) block.notes.forEach((one, n) => look(block, one.text, n))
  const [pre, post] = [bare(hit.pre), bare(hit.post)]
  const isLike = (one: (typeof all)[number]) => {
    const [a, b] = [Math.min(10, one.pre.length, pre.length), Math.min(10, one.post.length, post.length)]
    return one.pre.slice(one.pre.length - a) === pre.slice(pre.length - a) && one.post.slice(0, b) === post.slice(0, b)
  }
  const near = (list: typeof all) => list.reduce<(typeof all)[number] | null>((best, one) => (best && Math.abs(best.at - hit.n) <= Math.abs(one.at - hit.n) ? best : one), null)
  return near(all.filter(isLike)) ?? near(all)
}

/** Rows a text takes when wrapped at whole words. */
export function wrapped(text: string, width: number): number {
  let count = 0
  for (const line of text.split('\n')) {
    count += 1
    let used = 0
    for (const word of line.split(' ')) {
      let need = cells(word)
      if (used > 0 && used + 1 + need <= width) {
        used += 1 + need
        continue
      }
      if (used > 0) count += 1
      while (need > width) {
        need -= width
        count += 1
      }
      used = need
    }
  }
  return count
}

/** Where each row of a text starts and ends when wrapped as `wrapped` counts it, without the spaces at its ends. */
export function broken(text: string, width: number): [number, number][] {
  const out: [number, number][] = []
  let start = 0
  for (const line of text.split('\n')) {
    let [from, to, used, at] = [start, start, 0, start]
    for (const word of line.split(' ')) {
      const need = cells(word)
      if (used > 0 && used + 1 + need > width) {
        out.push([from, to])
        used = 0
      }
      if (used === 0) from = at
      used = used > 0 ? used + 1 + need : need
      while (used > width) {
        // A word longer than the row goes on in the next one.
        let [end, size] = [from, 0]
        for (const char of text.slice(from)) {
          if (size + cells(char) > width) break
          size += cells(char)
          end += char.length
        }
        if (end === from) break
        out.push([from, end])
        from = end
        used -= size
      }
      to = at + word.length
      at = to + 1
    }
    out.push([from, to])
    start += line.length + 1
  }
  return out.map(([a, b]) => {
    while (a < b && text[a] === ' ') a += 1
    while (b > a && text[b - 1] === ' ') b -= 1
    return [a, b]
  })
}

/** The part of some pieces of text that stands between two places in the whole. */
export function between<T extends { t: string }>(pieces: T[], from: number, to: number): T[] {
  const out: T[] = []
  let start = 0
  for (const piece of pieces) {
    const [a, b] = [Math.max(from, start), Math.min(to, start + piece.t.length)]
    if (a < b) out.push({ ...piece, t: piece.t.slice(a - start, b - start) })
    start += piece.t.length
  }
  return out
}

/** The pieces of a changed paragraph, cut where something is new, with the words that went put back where they stood. */
export function edited<T extends { t: string }>(pieces: T[], diff: Block['diff']): ((T | { t: string }) & { edit?: 1 | -1 })[] {
  if (!diff) return pieces
  const out: ((T | { t: string }) & { edit?: 1 | -1 })[] = []
  let at = 0
  diff.forEach(([sign, text], n) => {
    if (sign < 0) {
      out.push({ t: text, edit: -1 })
      // The old word and the new one would read as one.
      if (/[\p{L}\p{N}]$/u.test(text) && /^[\p{L}\p{N}]/u.test(diff[n + 1]?.[1] ?? '')) out.push({ t: ' ' })
      return
    }
    for (const piece of between(pieces, at, at + text.length)) out.push(sign === 0 ? piece : { ...piece, edit: 1 })
    at += text.length
  })
  return out
}

/** Which change something marked belongs to: the last that starts at it or before it. A run of new paragraphs is one change. */
export function changeAt(all: Change[], at: { u: number; k: number }, side: Change['in'] = 0): number {
  let [low, high] = [0, all.length]
  while (low < high) {
    const mid = (low + high) >> 1
    const one = all[mid]!
    if ((one.u - at.u || one.k - at.k || one.in - side) <= 0) low = mid + 1
    else high = mid
  }
  return low - 1
}

/** A page on its desk, in columns: the desk left of it, its own margins, all of it, and what its words get. */
export function paper(frame: number): { desk: number; side: number; page: number; width: number } {
  const desk = frame >= 56 ? 2 : 1
  const side = frame >= 72 ? 5 : frame >= 56 ? 3 : frame >= 40 ? 2 : 1
  // Right of the page stand three columns of desk, where the scrollbar shows; what scrolls is one column wider than the frame.
  const page = frame - desk - 2
  return { desk, side, page, width: page - 2 * side }
}

/** The file's own contents list, or the headings of the pages at hand where it has none. */
export function contents(doc: Doc): Entry[] {
  if (doc.outline.length) return doc.outline
  return doc.blocks.filter(b => /^(h\d|title)$/.test(b.kind)).map(b => ({ u: b.u, k: b.k, level: b.kind === 'title' ? 1 : Number(b.kind[1]), text: b.text.trim() }))
}

export type Row = { key: string; u: number; k: number; top: number; height: number }
/** A paragraph set in its column: its indent, its list mark, and the width its words wrap at. */
export type Placed = { block: Block; indent: number; mark: string; label: string; width: number }
export type Drawn =
  | { kind: 'unit'; gap: number; u: number }
  | { kind: 'para'; gap: number; item: Placed }
  | { kind: 'row'; gap: number; key: string; cells: { width: number; items: Placed[] }[]; isHead: boolean }
  /** A paragraph that went, or the line that says how many more did. */
  | { kind: 'cut'; gap: number; key: string; at: Change; indent: number; width: number; text: string; isGone: boolean }

export const keyOf = (at: { u: number; k: number }) => `b${at.u}-${at.k}`
export const keyOfChange = (one: Change) => (one.in === 0 ? keyOf(one) : `${one.in > 0 ? 'x' : 'y'}${one.u}-${one.k}-0`)

/** What stands after a paragraph whose notes are folded away. */
export const tag = (block: Block, isNoted: boolean) => {
  if (isNoted || !block.notes.length) return ''
  if (block.notes[0]!.who === 'Notes') return ''
  // Its inner spaces never break, so that the color behind it stays in one piece.
  return block.notes.length === 1 ? ' \u00a0comment\u00a0' : ` \u00a0${block.notes.length}\u00a0comments\u00a0`
}

function place(block: Block, width: number, label = ''): Placed {
  const mark = block.mark ? `${block.mark} ` : ''
  const deep = block.kind === 'li' ? 2 * block.level : block.kind === 'p' ? Math.round(block.indent / 180) : 0
  const indent = Math.min(deep, 10, Math.floor(width / 4))
  return { block, indent, mark, label, width: Math.max(8, width - indent - mark.length) }
}

/** Column widths for a table that fits side by side; null when the columns would be too thin to read. */
function columns(all: Block[], room: number): number[] | null {
  const count = Math.max(...all.map(b => b.cell![2])) + 1
  const longest = Array.from({ length: count }, () => 3)
  const least = Array.from({ length: count }, () => 3)
  // A column of figures or single words may be as thin as its longest word; one of sentences needs more.
  const isThin = longest.map((_, c) => all.every(b => b.cell![2] !== c || b.cell![1] === 0 || cells(b.text) <= 9))
  for (const block of all) {
    const c = block.cell![2]
    const size = cells(block.text) + (block.mark ? block.mark.length + 1 : 0)
    longest[c] = Math.max(longest[c]!, size)
    least[c] = Math.max(least[c]!, Math.min(size, 16, Math.max(isThin[c] ? 3 : 9, ...block.text.split(/\s+/).map(cells))))
  }
  const free = room - 2 * (count - 1)
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
  if (sum(longest) <= free) return longest
  if (sum(least) > free) return null
  const want = longest.map((size, c) => Math.sqrt(size - least[c]!))
  const spare = free - sum(least)
  return least.map((size, c) => size + Math.floor((spare * want[c]!) / Math.max(1, sum(want))))
}

/**
 * The window as it is drawn, and the row each paragraph stands on. `pad` is the white above and under the words of a page
 * drawn as paper, with one row of desk above it: a PDF has such a page for each of its own, a Word file one for all that is loaded.
 * `isMarked`: with what changed, so that what went takes its rows too.
 */
export function arrange(doc: Doc, width: number, isNoted: boolean, pad = 0, isMarked = false): { blocks: Drawn[]; rows: Row[] } {
  const out: Drawn[] = []
  const rows: Row[] = []
  const isRuled = doc.unit === 'page' || doc.unit === 'slide'
  const shown = doc.blocks
  let top = pad > 0 && !isRuled ? 1 + pad : 0
  const textOf = (block: Block) => (isMarked && block.diff ? edited([{ t: block.text }], block.diff).map(one => one.t).join('') : block.text)
  const heightOf = (item: Placed) => wrapped(item.label + textOf(item.block) + tag(item.block, isNoted), item.width)
  const noteRows = (block: Block) => (isNoted ? block.notes.reduce((n, note) => n + 1 + wrapped(`${note.who}: ${note.text}`, width - 4), 0) : 0)
  const cuts = (block: Block, cut: Cut | undefined, side: 'x' | 'y') => {
    if (!cut || !isMarked) return
    const indent = block.kind === 'li' ? 2 : 0
    const lines = [...cut.gone.map(text => ({ text, isGone: true })), ...(cut.more > 0 ? [{ text: `and ${cut.more.toLocaleString('en')} more paragraph${cut.more === 1 ? '' : 's'} taken out`, isGone: false }] : [])]
    lines.forEach((one, n) => {
      const drawn = { kind: 'cut' as const, gap: out.length === 0 || block.kind === 'li' || block.cell ? 0 : 1, key: `${side}${block.u}-${block.k}-${n}`, at: { u: block.u, k: block.k, in: side === 'x' ? 1 as const : -1 as const }, indent, width: Math.max(8, width - indent), ...one }
      const height = wrapped(one.text, drawn.width)
      out.push(drawn)
      rows.push({ key: drawn.key, u: block.u, k: block.k, top: top + drawn.gap, height })
      top += drawn.gap + height
    })
  }
  const add = (drawn: Exclude<Drawn, { kind: 'unit' | 'cut' }>) => {
    top += drawn.gap
    out.push(drawn)
    const sets = drawn.kind === 'para' ? [{ items: [drawn.item] }] : drawn.cells
    let tallest = 1
    let notes = 0
    for (const set of sets) {
      let down = 0
      for (const item of set.items) {
        const height = heightOf(item)
        rows.push({ key: drawn.kind === 'row' ? drawn.key : keyOf(item.block), u: item.block.u, k: item.block.k, top: top + down, height })
        down += height
        notes += noteRows(item.block)
      }
      tallest = Math.max(tallest, down)
    }
    top += tallest + (drawn.kind === 'row' && drawn.isHead ? 1 : 0) + notes
  }
  for (let i = 0; i < shown.length; ) {
    const block = shown[i]!
    const before = shown[i - 1]
    const isFirst = !before || before.u !== block.u
    if (isFirst && isRuled) {
      const gap = !before ? 0 : pad > 0 ? 1 : 2
      top += gap + (before ? pad : 0)
      rows.push({ key: `u${block.u}`, u: block.u, k: -1, top, height: 1 })
      out.push({ kind: 'unit', gap, u: block.u })
      top += 1 + pad
    }
    cuts(block, block.above, 'y')
    const gap =
      isFirst && isRuled ? (pad > 0 ? 0 : 1)
      : !before ? (isMarked && block.above ? 1 : 0)
      : block.kind === 'h1' && doc.unit !== 'slide' ? 2
      : block.kind === 'li' && before.kind === 'li' && !block.cell && !block.gap ? 0
      : 1
    if (!block.cell) {
      add({ kind: 'para', gap, item: place(block, width) })
      cuts(block, block.cut, 'x')
      i += 1
      continue
    }
    const table = block.cell[0]
    let end = i
    while (end < shown.length && shown[end]!.cell?.[0] === table) end += 1
    const all = shown.slice(i, end)
    i = end
    const widths = columns(all, width)
    const numbers = [...new Set(all.map(one => one.cell![1]))]
    const names = new Map(all.filter(one => one.cell![1] === 0).map(one => [one.cell![2], one.text]))
    const sets = numbers.map(row => all.filter(one => one.cell![1] === row))
    if (!widths) {
      // Too many columns to stand side by side: one line a cell, named by its column.
      sets.forEach((set, n) => set.forEach((one, c) => {
        const name = one.cell![1] > 0 ? names.get(one.cell![2]) : undefined
        add({ kind: 'para', gap: n === 0 && c === 0 ? gap : c === 0 ? 1 : 0, item: place(one, width, name ? `${name}: ` : '') })
        cuts(one, one.cut, 'x')
      }))
      continue
    }
    const drawn = sets.map(set => widths.map((size, c) => ({ width: size, items: set.filter(one => one.cell![2] === c).map(one => place(one, size)) })))
    const isLoose = drawn.some(row => row.some(cell => cell.items.length > 1 || cell.items.some(item => heightOf(item) > 1)))
    drawn.forEach((row, n) => {
      add({ kind: 'row', key: keyOf(sets[n]![0]!), gap: n === 0 ? gap : isLoose && n > 1 ? 1 : 0, cells: row, isHead: n === 0 && drawn.length > 1 })
      for (const one of sets[n]!) cuts(one, one.cut, 'x')
    })
  }
  return { blocks: out, rows }
}

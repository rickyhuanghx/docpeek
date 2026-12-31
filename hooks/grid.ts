import type { Cell, Grid, GridRow } from '../types'
import { cells, fit, has, pad } from './text'

/** Columns A, B ... Z, AA. */
export function letters(n: number): string {
  let out = ''
  for (let k = n; k >= 0; k = Math.floor(k / 26) - 1) out = String.fromCharCode(65 + (k % 26)) + out
  return out
}

export type Column = { c: number; width: number; isRight: boolean }
export type Sheet = {
  /** Width of the row numbers. */
  gutter: number
  shown: Column[]
  /** Whether columns are left out on either side, and where a step to each side starts. */
  before: number | null; after: number | null
  /** How many of the sheet's columns are past the right edge. */
  hiddenAfter: number
}

const GAP = 2
const THIN = 4
const WORDS = 30

/** The columns that fit from the `left`th on. The first column stays in view: it is what names each row. */
export function layout(grid: Grid, left: number, room: number): Sheet {
  const gutter = String(Math.max(1, ...grid.rows.map(row => row.r), ...grid.head.map(row => row.r))).length
  const size = new Map<number, { longest: number; numbers: number; words: number }>()
  for (const c of grid.columns) size.set(c, { longest: cells(letters(c)), numbers: 0, words: 0 })
  const count = (row: GridRow, isHead: boolean) => {
    for (const [c, text, kind] of row.cells) {
      const one = size.get(c)
      if (!one) continue
      one.longest = Math.max(one.longest, isHead ? Math.min(cells(text), 18) : cells(text))
      if (!isHead) kind === 'n' ? (one.numbers += 1) : (one.words += 1)
    }
  }
  grid.head.forEach(row => count(row, true))
  grid.rows.forEach(row => count(row, false))
  const want = (c: number) => Math.max(THIN, Math.min(size.get(c)!.longest, WORDS))
  const isRight = (c: number) => size.get(c)!.numbers > size.get(c)!.words
  const free = room - gutter - GAP
  const all = grid.columns
  const start = Math.max(0, Math.min(left, all.length - 1))
  const pinned = start > 0 ? [all[0]!] : []
  const picked: number[] = [...pinned]
  let used = pinned.reduce((n, c) => n + Math.min(want(c), 22) + GAP, 0)
  let next = start
  while (next < all.length) {
    const width = want(all[next]!)
    if (picked.length > pinned.length && used + width > free) break
    picked.push(all[next]!)
    used += width + GAP
    next += 1
  }
  const shown = picked.map((c, k): Column => ({ c, width: Math.min(k === 0 && pinned.length ? Math.min(want(c), 22) : want(c), Math.max(THIN, free)), isRight: isRight(c) }))
  // Room left over goes to the columns that were cut short.
  let spare = free - shown.reduce((n, one) => n + one.width, 0) - GAP * (shown.length - 1)
  for (let isMoved = true; spare > 0 && isMoved; ) {
    isMoved = false
    for (const one of shown) {
      if (spare > 0 && one.width < size.get(one.c)!.longest) {
        one.width += 1
        spare -= 1
        isMoved = true
      }
    }
  }
  // A step back shows as many columns as fit before the first one now in view.
  let back = start
  for (let room2 = free - (all.length ? Math.min(want(all[0]!), 22) + GAP : 0); back > 0; back -= 1) {
    room2 -= want(all[back - 1]!) + GAP
    if (room2 < 0 && back < start) break
  }
  return { gutter, shown, before: start > 0 ? (back <= 1 ? 0 : back) : null, after: next < all.length ? next : null, hiddenAfter: all.length - next }
}

export type Piece = { t: string; hit?: true; error?: true }

/** One row as a line of text, cut into pieces where a cell is found or is an error. */
export function line(row: GridRow, sheet: Sheet, want: string): Piece[] {
  const out: Piece[] = []
  const put = (t: string, more: { hit?: true; error?: true } = {}) => {
    const last = out[out.length - 1]
    if (last && !more.hit && !more.error && !last.hit && !last.error) last.t += t
    else out.push({ t, ...more })
  }
  const by = new Map<number, Cell>(row.cells.map(cell => [cell[0], cell]))
  sheet.shown.forEach((column, k) => {
    const cell = by.get(column.c)
    const text = cell ? fit(cell[1].replace(/\s*\n\s*/g, ' '), column.width) : ''
    const isRight = column.isRight && (cell?.[2] === 'n' || cell?.[2] === 'e' || cell?.[2] === 's')
    const isHit = cell !== undefined && has(cell[1], want)
    const isLast = k === sheet.shown.length - 1
    const full = pad(text, column.width, isRight)
    if (isHit || cell?.[2] === 'e') {
      const at = full.indexOf(text)
      put(full.slice(0, at))
      put(text, isHit ? { hit: true } : { error: true })
      put(isLast ? '' : full.slice(at + text.length))
    } else put(isLast && !isRight ? text : full)
    if (!isLast) put(' '.repeat(GAP))
  })
  return out.filter(piece => piece.t !== '')
}

/** What each column is called: its heading, or its letter. */
export function nameOf(grid: Grid, c: number): string {
  const row = grid.head.find(one => one.r === grid.names)
  return row?.cells.find(cell => cell[0] === c)?.[1].replace(/\s*\n\s*/g, ' ') ?? `Column ${letters(c)}`
}

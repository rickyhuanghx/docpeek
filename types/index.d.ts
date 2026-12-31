export type Kind = 'pdf' | 'word' | 'sheets' | 'slides'
export type Filter = 'all' | Kind
export type FileRow = {
  path: string; name: string; folder: string; kind: Kind; age: string; mtime: number; size: string
  /** For a file found by what it says: how many matches it has, and the first one with the words on either side. */
  matches?: number; said?: [string, string, string]
  /** For a file Claude suggests: why it may be the one meant. */
  why?: string
}
export type Span = { t: string; b?: 1; i?: 1 }
export type Note = { who: string; text: string }
/** One paragraph. `u` is the page, slide or section it stands in, counted from 1, and `k` its number there. */
export type Block = {
  u: number; k: number; kind: string; text: string; spans: Span[]; notes: Note[]
  /** The bullet or number it carries, and how deep the list is. */
  mark: string | null; level: number
  /** Left indent in twentieths of a point. */
  indent: number
  /** Set where the file does not start its lines at the left. */
  align?: 'center' | 'right'
  /** Table, row and column, when it stands in a table. */
  cell: [number, number, number] | null
  /** Set where a new box starts on a slide. */
  gap?: 1
  /** Set where it changed: its text in pieces, as it was (0) or new (1), with the words that went (-1) put in where they stood. */
  diff?: [0 | 1 | -1, string][]
  /** Paragraphs that went from under it, and, on the first one, from above it. */
  cut?: Cut; above?: Cut
}
/** The first of the paragraphs that went from one place, and how many more there were. */
export type Cut = { gone: string[]; more: number }
/** A change: its paragraph, and where to look: at that (0), at what went from under it (1) or from above it (-1). */
export type Change = { u: number; k: number; in: 0 | 1 | -1 }
/** Column, what it shows, what it is (n number, d date, s words, b yes or no, e error), and the formula behind it. */
export type Cell = [number, string, 'n' | 'd' | 's' | 'b' | 'e', string | null]
export type GridRow = { r: number; cells: Cell[] }
export type Grid = {
  at: number; sheets: { name: string; hidden: boolean }[]
  /** The rows that stay in view, and which of them names the columns. */
  head: GridRow[]; names: number | null
  /** A window of rows: `from` to `to` of `rowsTotal`, counted from 1 over the rows that hold anything. */
  rows: GridRow[]; from: number; to: number; rowsTotal: number; columns: number[]
}
export type Entry = { u: number; k: number; level: number; text: string }
/** A file, or the window of it that is loaded: units `from` to `to` of `total`. */
export type Doc = FileRow & {
  unit: 'page' | 'slide' | 'section' | 'part' | 'sheet'; total: number; from: number; to: number
  /** What changed since an earlier version, in reading order, where one is known. */
  changes?: Change[]
  blocks: Block[]; grid?: Grid; outline: Entry[]; facts: string; noted: number; hidden?: number[]; warn: string | null
  /** The file's time and size when it was read. */
  stamp: string
}
/** One match: its page, slide, section or sheet, which of the matches there it is, and the words around it. */
export type Hit = {
  u: number; n: number; pre: string; hit: string; post: string
  /** In a sheet: its place among the shown rows (0 for a heading), that row's own number, and the column. */
  k?: number; r?: number; c?: number
}
/** The matches at hand, how many there are in all and in how many units, and the one in view. */
export type Search = {
  text: string; hits: Hit[]; total: number; held: number; at: number
  /** The one in view, on the page: its paragraph, which match of that paragraph's, and in which of its notes, if in one. */
  on: { u: number; k: number; nth: number; note: number } | null
}
/** A place to go back to: a file and where in it, or, without a path, a list of files. */
export type Stop = { path: string | null; name: string; where: string; u: number; k: number; left: number; query: string; filter: Filter }
export type Trail = { past: Stop[]; ahead: Stop[] }
/** Where the person was in a file, and when. */
export type Place = { u: number; k: number; at: number }
export type View = {
  screen: 'files' | 'doc' | 'contents' | 'row' | 'results'
  /** `files` by their names, `inside` by what they say; `query` is what was asked for, and `typed` what a field holds so far. */
  filter: Filter; query: string; files: FileRow[]; inside: FileRow[]; typed: string
  /** About how many files say it, of which `inside` has the newest. */
  insideOf: number
  /** Those Claude suggests when the words describe a file, and whether it is still being asked. */
  picks: FileRow[]; isAsked: boolean
  /** Those the chat has named, when the words point at one of them. */
  chat: FileRow[]
  doc: Doc | null
  /** The file opened last in an earlier session, until one is opened in this one. */
  last: FileRow | null
  /** The search that n and p step through, and the one whose matches are listed. */
  search: Search | null; seek: Search | null
  isLooking: boolean
  asking: null | 'find' | 'goto' | 'name'
  /** A new number for each field drawn: under a key it has seen, the engine shows what that field was left holding. */
  field: number
  /** What was typed before the field was there to type in. */
  preset: string
  /** The sheet's first shown column after the pinned one, and the row opened as a card. */
  left: number; row: number | null
  /** Whether changes are marked, and which of them is in view; -1 before the first is gone to. */
  isMarked: boolean; change: number
  isNoted: boolean; isFull: boolean; isNarrow: boolean
  note: string | null
  /** Counts the writes, so that a drawing can say which one it shows. */
  turn: number
}
/** What stands at the top of the window. */
export type Spot = { u: number; k: number }
/** The files Claude's last message named, or changed: offered above the prompt until looked at, dismissed, or the next prompt. */
export type Named = { files: (FileRow & { changes?: number })[]; isShown: boolean }

declare module 'claude-code' {
  interface PluginState {
    docpeek: { view: Shaped<View>; spot: Shaped<Spot>; trail: Shaped<Trail>; named: Shaped<Named>; apps: Shaped<Record<string, string>> }
  }
}

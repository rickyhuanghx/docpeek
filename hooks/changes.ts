import type { FileRow } from '../types'

/** What names a Word file in a prompt or a command, and what says which folder the names after it count from. */
export const WORD = /\.doc[xm]\b/i
const FOLDER = /\bcd\s/
/** How many files are kept, and how many characters of theirs in all. */
const FILES = 12
const ROOM = 8_000_000

/** A Word file with the words of each paragraph, as the reader hands them over. */
export type Words = FileRow & { stamp: string; texts: string[] }
type Version = { stamp: string; texts: string[] }
/**
 * A Word file as it is, and as it was before the last round that changed it: a round is one prompt and what Claude does about it.
 * `isAsked`: the person or Claude's answer named it, or it was opened here; the others are only seen in a command, and never offered.
 */
export type Kept = { file: FileRow; now: Version; was: Version | null; round: number; read: number; isAsked: boolean; isSeen: boolean; isHidden: boolean }

const isSame = (a: string[], b: string[]) => a.length === b.length && a.every((text, n) => text === b[n])
const sizeOf = (one: Kept) => [one.now, one.was].reduce((n, version) => n + (version?.texts.reduce((all, text) => all + text.length + 8, 0) ?? 0), 0)

/** Earlier versions of the Word files the chat is about. They are held in this mod's own memory, and are gone when the session is. */
export function keeper() {
  const all = new Map<string, Kept>()
  let round = 0
  return {
    all,
    /** What changes from here on is told apart from what changed before. */
    next: () => void (round += 1),
    /** Those that changed in this round. */
    changed: () => [...all.values()].filter(one => one.was !== null && one.round === round),
    /** Takes in what was read. `read` numbers the readings by when they started: one that ends late says nothing about now. */
    take(files: Words[], read: number, isAsked: boolean) {
      for (const { stamp, texts, ...file } of files) {
        const had = all.get(file.path)
        if (had && had.read > read) continue
        const one: Kept = had ?? { file, now: { stamp, texts }, was: null, round, read, isAsked: false, isSeen: true, isHidden: false }
        if (!isSame(one.now.texts, texts)) {
          if (one.was === null || one.round !== round) one.was = one.now
          if (isSame(one.was.texts, texts)) one.was = null
          Object.assign(one, { round, isSeen: false, isHidden: false })
        }
        Object.assign(one, { file, now: { stamp, texts }, read, isAsked: one.isAsked || isAsked })
        // The one last read stands last, and the first to go is one that nobody asked for.
        all.delete(file.path)
        all.set(file.path, one)
      }
      while (all.size > FILES || (all.size > 1 && [...all.values()].reduce((n, one) => n + sizeOf(one), 0) > ROOM)) {
        all.delete([...all].find(([, one]) => !one.isAsked)?.[0] ?? all.keys().next().value!)
      }
    },
  }
}

/** Every text in what a tool is given, without the lines that name no Word file and enter no folder. */
export function naming(input: unknown): string {
  const texts: string[] = []
  const look = (one: unknown, depth: number) => {
    if (typeof one === 'string') texts.push(one)
    else if (one && typeof one === 'object' && depth < 6) for (const inner of Object.values(one)) look(inner, depth + 1)
  }
  look(input, 0)
  const said = texts.filter(text => WORD.test(text))
  return said.flatMap(text => text.split('\n')).filter(line => WORD.test(line) || FOLDER.test(line)).join('\n').slice(-16_000)
}

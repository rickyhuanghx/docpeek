import { expect, test } from 'claude-code/testing'
import { locate, marked } from '../hooks/text'
import type { Block, Doc, Hit } from '../types'

// A search reads the page whole; the panel shows it by paragraphs. The words around a match say which one it is.

const block = (u: number, k: number, text: string, notes: string[] = []): Block =>
  ({ u, k, kind: 'p', text, spans: [{ t: text }], notes: notes.map(one => ({ who: 'Notes', text: one })), mark: null, level: 0, indent: 0, cell: null })
const doc = (...blocks: Block[]) => ({ blocks }) as unknown as Doc
const hit = (u: number, n: number, pre: string, word: string, post: string): Hit => ({ u, n, pre, hit: word, post })

test('the match after a running header is found by its words, not by its number', () => {
  // On the page the header says "fog" first, and the panel leaves the header out.
  const page = doc(block(1, 0, 'The fog came in.'), block(1, 1, 'Then the fog lifted.'))
  const found = locate(page, hit(1, 2, '…came in. Then the ', 'fog', ' lifted.'), 'fog')
  expect([found?.block.k, found?.nth, found?.note]).toEqual([1, 1, -1])
})

test('two in one paragraph are told apart', () => {
  const page = doc(block(1, 0, 'Fog at dawn, and fog at dusk.'))
  expect(locate(page, hit(1, 1, 'Fog at dawn, and ', 'fog', ' at dusk.'), 'fog')?.nth).toBe(2)
  expect(marked(page.blocks[0]!, 'fog').filter(piece => piece.hit).map(piece => piece.hit)).toEqual([1, 2])
})

test('matches that run over the edge of bold words are cut there, and none is lost', () => {
  const text = 'aab aab aab'
  const spans = [{ t: 'aa' }, { t: 'b a', b: 1 as const }, { t: 'ab' }, { t: ' aab', i: 1 as const }]
  const made = marked({ text, spans }, 'aab')
  expect(made.map(piece => piece.t).join('')).toBe(text)
  expect(made.map(piece => [piece.t, piece.hit])).toEqual([['aa', 1], ['b', 1], [' ', undefined], ['a', 2], ['ab', 2], [' ', undefined], ['aab', 3]])
  const many = 'xy'.repeat(20000)
  const before = Date.now()
  expect(marked({ text: many, spans: [...many].map(t => ({ t })) }, 'xy').length).toBe(40000)
  expect(Date.now() - before < 1500).toBe(true)
})

test("a match in the speaker's notes says which note", () => {
  const slide = doc(block(8, 0, 'Finding 7', ['A needle hides here.']))
  expect(locate(slide, hit(8, 0, 'A ', 'needle', ' hides here.'), 'needle')?.note).toBe(0)
})

test('a match the panel does not show is not found', () => {
  expect(locate(doc(block(1, 0, 'Nothing here.')), hit(1, 0, 'The ', 'fog', ' came in.'), 'fog')).toBe(null)
})

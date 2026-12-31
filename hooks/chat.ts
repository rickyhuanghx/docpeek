import type { FileRow, Kind } from '../types'

/** A file the chat has named: `turn` is 0 for those in the last message that named any, 1 for the one before, and so on. */
export type ChatFile = FileRow & { day: string; turn: number }

/** A file ending peek can show. */
export const SHOWN = /\.(pdf|docx|docm|xlsx|xlsm|pptx|pptm|ppsx)\b/i

const DONE = 'show|showed|shown|give|gave|given|send|sent|find|found|name|named|mention|mentioned|list|listed|say|said|open|opened|write|wrote|written|make|made|save|saved|create|created|build|built|mean|meant|tell|told|link|linked|suggest|suggested|recommend|recommended|share|shared|pull|pulled|point|pointed|edit|edited|update|updated|finish|finished'
const BY_CLAUDE = new RegExp(`\\b(?:you|u|claude)(?:['\u2019]?ve|['\u2019]?d)?\\s+(?:(?:have|had|just|already|only|recently|last)\\s+){0,3}(?:${DONE})\\b`, 'i')
const IN_CHAT = new RegExp(`\\b(?:above\\W*$|(?:in|from) (?:this|the|our) (?:chat|conversation)|(?:you|we)(?:['\u2019]ve|['\u2019]re)?\\s+(?:(?:have|had|just|were|are|been)\\s+){0,3}(?:discuss(?:ed|ing)|talk(?:ed|ing)|look(?:ed|ing)|work(?:ed|ing)))\\b`, 'i')
/** These point only when nothing else is said, and not at what the person or someone else did: "the report I just made" is theirs. */
const THIS = new RegExp(`\\b(?:it|that|this|these|those|them|just (?:now|${DONE}))\\b`, 'i')
const SOMEONE = /\b(?:i|my|he|she|they)\b/i

/** Words that say nothing about which file is meant; `DONE` is added to them. */
const SMALL = new Set(`a about again already an and are article at been can chat claude conversation could d deck discussed discussing doc docs document documents docx draft essay
excel file files for from had have here i in into is it its just last latest let look looked looking lets me my new newest now of on one ones only our paper papers path pdf pdfs peek
please powerpoint pptx presentation re recent recently report s see sheet sheets slide slides spreadsheet spreadsheets talked talking that the them there these thing this those to
u up us ve was we were what which with word workbook worked working xlsx you your above ${DONE.replace(/\|/g, ' ')}`.split(/\s+/))

const KIND_WORDS: [Kind, RegExp][] = [
  ['pdf', /\bpdfs?\b/i], ['word', /\b(?:word|docx)\b/i], ['sheets', /\b(?:excel|xlsx|(?:spread)?sheets?|workbook)\b/i], ['slides', /\b(?:powerpoint|pptx|slides?|deck|presentation)\b/i],
]

/**
 * Whether words point at a file the chat has named, as "the paper you just showed me" and "that one" do, and what else they say of it.
 * "The essay that won" is a description.
 */
export function pointing(text: string): { isClaude: boolean; rest: string[] } | null {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) as string[]
  const rest = words.filter(word => !SMALL.has(word))
  const isClaude = BY_CLAUDE.test(text)
  if (!isClaude && !IN_CHAT.test(text) && (rest.length || !THIS.test(text) || SOMEONE.test(text))) return null
  return { isClaude, rest }
}

/**
 * Which of the chat's files, last named first, the words mean. `one` is set where there is no doubt; otherwise the person chooses
 * from `files`, and `isOpen` says that it may be none of them.
 */
export function meantBy(text: string, { isClaude, rest }: { isClaude: boolean; rest: string[] }, named: ChatFile[]): { files: ChatFile[]; one: ChatFile | null; isOpen: boolean } {
  const kinds = KIND_WORDS.filter(([, words]) => words.test(text)).map(([kind]) => kind)
  const ofKind = named.filter(file => !kinds.length || kinds.includes(file.kind))
  const called = ofKind.filter(file => rest.every(word => file.name.toLowerCase().includes(word)))
  // "The philosophy paper you just showed me": where one file was just named, that is the one, whatever it is called.
  const newest = ofKind.filter(file => file.turn === 0)
  const fit = called.length || !isClaude || newest.length !== 1 || !/\bjust\b/i.test(text) ? called : newest
  const last = fit.filter(file => file.turn === fit[0]!.turn)
  return { files: [...fit, ...named.filter(file => !fit.includes(file))], one: last.length === 1 ? last[0]! : null, isOpen: fit.length === 0 }
}

/** What messages say of files: the lines that name one, without what the engine adds to a message. */
export const naming = (texts: string[]) => texts
  .map(text => text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').split('\n').filter(line => SHOWN.test(line)).join('\n'))
  .filter(text => text !== '')

/**
 * Light formatting in task descriptions: **bold** and __underline__ (they can be combined, e.g. **__both__**).
 * The text stays plain text in the database; the marks are drawn on the timeline and in exports.
 */

export interface Run { t: string; b: boolean; u: boolean }
export type Mark = 'b' | 'u'
const TOKEN: Record<Mark, string> = { b: '**', u: '__' }

/** Text split into runs of the same style. A mark with no partner is kept as ordinary text. */
export function parseRuns(text: string): Run[] {
  // Find pairs first, so a lone "**" stays as typed.
  const pairs = new Map<number, Mark>()
  for (const m of ['b', 'u'] as Mark[]) {
    const tok = TOKEN[m]
    const at: number[] = []
    for (let i = text.indexOf(tok); i >= 0; i = text.indexOf(tok, i + 2)) at.push(i)
    for (let k = 0; k + 1 < at.length; k += 2) { pairs.set(at[k], m); pairs.set(at[k + 1], m) }
  }
  const runs: Run[] = []
  let b = false, u = false, cur = ''
  const push = () => { if (cur) { runs.push({ t: cur, b, u }); cur = '' } }
  for (let i = 0; i < text.length;) {
    const m = pairs.get(i)
    if (m) { push(); if (m === 'b') b = !b; else u = !u; i += 2; continue }
    cur += text[i++]
  }
  push()
  return runs
}

/** The text without its marks (for tooltips, search and anywhere that shows plain text). */
export const plainText = (text: string) => parseRuns(text).map((r) => r.t).join('')

/**
 * Bold or underline the selected text (or take it off, when the selection is already wrapped in that mark).
 * Returns the new text and where the selection now sits.
 */
export function toggleMark(value: string, start: number, end: number, mark: Mark): { value: string; start: number; end: number } {
  const tok = TOKEN[mark]
  // Leave spaces at the ends of the selection outside the marks.
  while (start < end && /\s/.test(value[start])) start++
  while (end > start && /\s/.test(value[end - 1])) end--
  const before = value.slice(0, start), sel = value.slice(start, end), after = value.slice(end)
  // Already marked just outside the selection: take the marks off.
  if (before.endsWith(tok) && after.startsWith(tok)) {
    return { value: before.slice(0, -2) + sel + after.slice(2), start: start - 2, end: end - 2 }
  }
  // The selection itself includes the marks: take them off.
  if (sel.length >= 4 && sel.startsWith(tok) && sel.endsWith(tok)) {
    return { value: before + sel.slice(2, -2) + after, start, end: end - 4 }
  }
  // Nothing selected: put an empty pair in and the cursor between them.
  return { value: before + tok + sel + tok + after, start: start + 2, end: end + 2 }
}

/** Runs with the same style next to each other made into one. */
function merge(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const r of runs) {
    const last = out[out.length - 1]
    if (last && last.b === r.b && last.u === r.u) last.t += r.t
    else if (r.t) out.push({ ...r })
  }
  return out
}

/**
 * Styled text onto lines that fit (line breaks in the text start new lines) (`width` measures one run), at most `most` lines; the last is cut short with "…" when
 * there's more. A word too long for a line is cut.
 */
export function wrapRuns(text: string, width: (r: Run) => number, room: number, most: number): Run[][] {
  const w = (rs: Run[]) => rs.reduce((a, r) => a + width(r), 0)
  // Words, each made of runs (a style can change inside a word).
  // (A line break in the text is kept as one: `null` between words.)
  const words: (Run[] | null)[] = []
  let word: Run[] = []
  for (const r of parseRuns(text)) {
    for (const part of r.t.split(/(\s+)/)) {
      if (!part) continue
      if (/^\s+$/.test(part)) { if (word.length) words.push(word); word = []; if (part.includes('\n') && words[words.length - 1] !== null) words.push(null) }
      else word.push({ t: part, b: r.b, u: r.u })
    }
  }
  if (word.length) words.push(word)
  /** Cut runs to fit, ending in "…". */
  const cut = (rs: Run[]): Run[] => {
    const chars = rs.flatMap((r) => [...r.t].map((c) => ({ t: c, b: r.b, u: r.u })))
    while (chars.length > 1 && w([...merge(chars), { t: '…', b: false, u: false }]) > room) chars.pop()
    while (chars.length && /\s/.test(chars[chars.length - 1].t)) chars.pop()
    return merge([...chars, { t: '…', b: chars[chars.length - 1]?.b ?? false, u: false }])
  }
  /** A line and the next word with a space between (underlined when both sides are). */
  const join = (line: Run[], next: Run[]): Run[] => {
    if (!line.length) return merge(next)
    const a = line[line.length - 1], z = next[0]
    return merge([...line, { t: ' ', b: a.b && z.b, u: a.u && z.u }, ...next])
  }
  const lines: Run[][] = []
  let cur: Run[] = []
  for (const wd of words) {
    if (!wd) { if (cur.length) lines.push(cur); cur = []; continue }
    const next = join(cur, wd)
    if (w(next) <= room) { cur = next; continue }
    if (cur.length) lines.push(cur)
    cur = w(wd) <= room ? merge(wd) : cut(wd)
  }
  if (cur.length) lines.push(cur)
  if (lines.length <= most) return lines
  const kept = lines.slice(0, most)
  kept[most - 1] = cut(lines.slice(most - 1).reduce((a, l) => join(a, l), [] as Run[]))
  return kept
}

/** Whether text has any **bold** or __underline__ marks in it. */
export const hasMarks = (text: string | null | undefined) => Boolean(text) && parseRuns(text!).some((r) => r.b || r.u)

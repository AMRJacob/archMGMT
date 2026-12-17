import type { Person, Phase, Task } from './types.ts'
import { addDays, formatDate, shortDate, today } from './dates.ts'
import { parseRuns, plainText, type Run } from './richText.ts'
import { milestoneColor, milestoneType, type MilestoneTypeInfo } from './milestones.ts'
import { whoLabel } from './assignees.ts'
import { STUDIO_CHART, type ChartColors } from './theme.ts'
import type { ExportPage } from './exportLook.ts'

/*
 * The schedule as a Gantt chart in a spreadsheet (.xlsx), for Excel or Google Sheets (Jacob, 12/17/2026).
 * Drawn to look like the app's own export of the chart: the same header, colours, lines and row layout.
 *  - Header: firm, project name, number · client; schedule type, date prepared and date range at the right.
 *  - Date header: months (a stronger line at each) over week columns numbered by their Monday, and the TODAY marker
 *    with its dashed line.
 *  - Phases on a light band with their colour as a stripe at the left; working view: General Tasks / Sheets /
 *    Project Manual headings, as on the timeline.
 *  - Bars are filled cells inset from the row (a border in the row's own colour above and below), phases solid and
 *    their work lighter; milestones are a ◆ in their type's colour with the date beside it.
 *  - Each description (when shown) sits under its name in small italic, as in the app, so bars stay one line tall.
 *  - The names column takes the width set by dragging in the app; paper size, margins and landscape come from Export,
 *    scaled to one page wide, with the date header repeated on each printed page.
 */

export interface GanttSheetInput {
  project: { name: string; number?: string | null; client?: string | null }
  firmName: string
  mode: 'working' | 'presentation'
  phases: Phase[]
  /** The items as the timeline shows them, in its order (dates rolled up, _depth for indent). */
  tasks: (Task & { _depth?: number; _rolled?: boolean })[]
  /** Presentation view: whether an item is shown. */
  presented?: (t: Task) => boolean
  people: Person[]
  phaseColor: Map<string, string>
  milestoneTypes: MilestoneTypeInfo[]
  /** The export's colours (its background choice included). */
  colors?: ChartColors
  /** Descriptions under the names. */
  notes?: boolean
  /** Long names wrap onto more lines (otherwise they're cut at the next column, as the app cuts them). */
  wrap?: boolean
  /** Alternate rows lightly shaded. */
  stripes?: boolean
  todayLine?: boolean
  /** The names column's width in chart units (the app's usual is 340). */
  namesW?: number
  page?: ExportPage
  /** Page margins in inches. */
  margins?: { t: number; b: number; l: number; r: number }
}

const DEFAULT_NAMES = 340
const FONT = 'Segoe UI'
const ZONE = { general: '#c98a12', sheets: '#8e3b6e', manual: '#3f7f6e' } as const
const ZONE_LABEL = { general: 'GENERAL TASKS', sheets: 'SHEETS', manual: 'PROJECT MANUAL' } as const
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const hexOk = (c: string | undefined, d = '#868e96') => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : d)
const argb = (c: string) => 'FF' + hexOk(c).slice(1).toUpperCase()
/** Mix two colours: t = 0 gives a, 1 gives b. */
function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(hexOk(h).slice(i, i + 2), 16))
  const [x, y] = [p(a), p(b)]
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')
}
/** Monday on or before a date. */
function mondayOf(iso: string): string {
  const d = new Date(iso + 'T12:00:00Z')
  return addDays(iso, -((d.getUTCDay() + 6) % 7))
}
const spanOf = (t: { start_date: string | null; due_date: string | null }): [string, string] | null => {
  const a = t.start_date ?? t.due_date, b = t.due_date ?? t.start_date
  return a && b ? (a <= b ? [a, b] : [b, a]) : null
}
/** A plain calendar date for the spreadsheet (no time of day, whatever the time zone). */
const day = (iso: string) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)))
const dateRange = (a: string, b: string) => a.slice(0, 4) === b.slice(0, 4)
  ? `${shortDate(a)} – ${shortDate(b)}, ${b.slice(0, 4)}`
  : `${shortDate(a)}, ${a.slice(0, 4)} – ${shortDate(b)}, ${b.slice(0, 4)}`

// ---- sizes: the app's chart units are about screen pixels; Excel widths are in characters, heights in points ----
const colChars = (px: number) => Math.max(0.5, (px - 5) / 7)
const pt = (px: number) => Math.round(px * 0.75 * 4) / 4

/** How many lines text takes in a given width (px), at a font size in points. */
let measurer: CanvasRenderingContext2D | null | undefined
function linesFor(text: string, widthPx: number, sizePt: number, italic = false): number {
  if (measurer === undefined) {
    try { measurer = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null } catch { measurer = null }
  }
  const px = sizePt / 0.75
  const w = (s: string) => {
    if (!measurer) return s.length * px * 0.52
    measurer.font = `${italic ? 'italic ' : ''}${px}px "${FONT}", "Segoe UI", Arial, sans-serif`
    return measurer.measureText(s).width * 1.06 // a little slack: spreadsheets set text a touch wider than a browser
  }
  let n = 0
  for (const para of text.split('\n')) {
    let line = ''
    n++
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (line && w(next) > widthPx) { n++; line = word } else line = next
    }
  }
  return Math.max(1, n)
}

type Row =
  | { kind: 'phase'; phase: Phase; color: string }
  | { kind: 'group'; label: string; color: string }
  | { kind: 'zone'; zone: keyof typeof ZONE; count: number; last: boolean }
  | { kind: 'task'; task: Task & { _depth?: number; _rolled?: boolean }; color: string; zone?: keyof typeof ZONE; zoneLast?: boolean }

export async function ganttSheet(input: GanttSheetInput): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs')
  const C = input.colors ?? STUDIO_CHART
  const pres = input.mode === 'presentation'
  const presented = input.presented ?? ((t: Task) => t.client_visible)
  const white = hexOk(C.bg, '#ffffff')
  const ink = hexOk(C.ink, '#1c1f23'), muted = hexOk(C.muted, '#6b7178')

  // ---- rows, as the timeline builds them ----
  const phases = [...input.phases].sort((a, b) => a.sort_order - b.sort_order || a.start_date.localeCompare(b.start_date))
  const byId = new Map(input.tasks.map((t) => [t.id, t]))
  const sideOf = (t: Task): keyof typeof ZONE => {
    let cur: Task | undefined = t
    for (let n = 0; cur && n < 12; n++) {
      if (cur.kind === 'sheet') return 'sheets'
      if (cur.kind === 'section') return 'manual'
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined
    }
    return 'general'
  }
  const rows: Row[] = []
  for (const phase of phases) {
    if (pres && !phase.client_visible) continue
    const color = input.phaseColor.get(phase.id) ?? '#868e96'
    rows.push({ kind: 'phase', phase, color })
    const list = input.tasks.filter((t) => t.phase_id === phase.id && (!pres || presented(t)))
    if (pres) list.forEach((task) => rows.push({ kind: 'task', task, color }))
    else {
      for (const zone of ['general', 'sheets', 'manual'] as const) {
        const part = list.filter((t) => sideOf(t) === zone)
        if (!part.length) continue
        rows.push({ kind: 'zone', zone, count: part.length, last: false })
        part.forEach((task, k) => rows.push({ kind: 'task', task, color, zone, zoneLast: k === part.length - 1 }))
      }
    }
  }
  const loose = input.tasks.filter((t) => !t.phase_id && (!pres || presented(t)))
  if (loose.length) {
    rows.push({ kind: 'group', label: 'No phase', color: '#8b8f94' })
    loose.forEach((task) => rows.push({ kind: 'task', task, color: '#8b8f94' }))
  }

  // ---- time range: whole months round everything shown, in weeks starting Monday ----
  const dates: string[] = []
  for (const r of rows) {
    if (r.kind === 'phase') dates.push(r.phase.start_date, r.phase.end_date)
    if (r.kind === 'task') for (const d of [r.task.start_date, r.task.due_date]) if (d) dates.push(d)
  }
  dates.sort()
  const has = dates.length > 0
  const first = has ? dates[0] : today(), last = has ? dates[dates.length - 1] : addDays(today(), 90)
  const monthStart = first.slice(0, 8) + '01'
  const lastDay = (() => { const d = day(last.slice(0, 8) + '01'); d.setUTCMonth(d.getUTCMonth() + 1, 0); return d.toISOString().slice(0, 10) })()
  const weeks: string[] = []
  for (let w = mondayOf(monthStart); w <= lastDay; w = addDays(w, 7)) weeks.push(w)

  // ---- columns: name | who (working) | start | end | one per week ----
  const namesPx = Math.max(180, input.namesW ?? DEFAULT_NAMES)
  // The names take one narrow column per level of the hierarchy, so each name starts in the column for its level:
  // phases in A, subphases in B, an item at depth d in column C + d; the last column (N) holds the longest names.
  const D = Math.max(0, ...rows.map((x) => (x.kind === 'task' ? Math.min(4, x.task._depth ?? 0) : 0)))
  const N = 3 + D
  const startCol = (depth: number) => 3 + Math.min(D, depth)
  const WHO = pres ? 0 : 1
  const cStart = N + 1 + WHO, cEnd = N + 2 + WHO, W0 = N + 3 + WHO
  const lastCol = W0 + weeks.length - 1
  const whoPx = 36, datePx = 50, weekPx = 23
  const LEVEL = 18 // each level's column (px)
  const namePx = Math.max(130, namesPx - whoPx * WHO - 2 * datePx + 40) // all the name columns together
  const mainPx = Math.max(110, namePx - (2 + D) * LEVEL)
  /** Width (px) from a name's first column to the end of the names. */
  const roomFrom = (col: number) => mainPx + (N - col) * LEVEL

  const wb = new ExcelJS.Workbook()
  wb.creator = 'archMGMT'
  const ws = wb.addWorksheet('Schedule', {
    views: [{ state: 'frozen', xSplit: W0 - 1, ySplit: 7, showGridLines: false }],
    properties: { defaultRowHeight: 15 },
  })
  for (let c = 1; c < N; c++) ws.getColumn(c).width = colChars(LEVEL)
  ws.getColumn(N).width = colChars(mainPx)
  if (WHO) ws.getColumn(N + 1).width = colChars(whoPx)
  ws.getColumn(cStart).width = colChars(datePx)
  ws.getColumn(cEnd).width = colChars(datePx)
  for (let i = 0; i < weeks.length; i++) ws.getColumn(W0 + i).width = colChars(weekPx)

  type Border = { style: 'thin' | 'medium' | 'thick' | 'dashed' | 'mediumDashed' | 'hair'; color: { argb: string } }
  const line = (c: string, style: Border['style'] = 'thin'): Border => ({ style, color: { argb: argb(c) } })
  const L = { line: line(C.line), strong: line(C.lineStrong), ink: line(ink) }
  const font = (o: { size?: number; bold?: boolean; italic?: boolean; color?: string; underline?: boolean } = {}) =>
    ({ name: FONT, size: o.size ?? 9.5, bold: o.bold, italic: o.italic, underline: o.underline, color: { argb: argb(o.color ?? ink) } })
  const fill = (c: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: argb(c) } })
  const paint = (r: number, c1: number, c2: number, color: string) => { for (let c = c1; c <= c2; c++) ws.getCell(r, c).fill = fill(color) }

  // ---- header (rows 1–4) ----
  const right = (r: number, value: string, f: ReturnType<typeof font>) => {
    const from = Math.max(W0, lastCol - 15)
    ws.mergeCells(r, from, r, lastCol)
    const c = ws.getCell(r, from)
    c.value = value; c.font = f; c.alignment = { horizontal: 'right', vertical: 'bottom' }
  }
  ws.getRow(1).height = pt(30)
  ws.getCell(1, 1).value = input.firmName.toUpperCase().split('').join(' ') // spaced out, as the app letters it
  ws.getCell(1, 1).font = font({ size: 8, bold: true, color: C.accent })
  ws.getCell(1, 1).alignment = { vertical: 'bottom' }
  right(1, (pres ? 'PROJECT SCHEDULE' : 'WORKING SCHEDULE').split('').join(' '), font({ size: 8, bold: true, color: muted }))
  ws.getRow(2).height = pt(34)
  ws.getCell(2, 1).value = input.project.name
  ws.getCell(2, 1).font = font({ size: 19, bold: true })
  ws.getCell(2, 1).alignment = { vertical: 'bottom' }
  right(2, `Prepared ${formatDate(today())}`, font({ size: 10.5 }))
  ws.getRow(3).height = pt(24)
  ws.getCell(3, 1).value = [input.project.number, input.project.client].filter(Boolean).join('  ·  ')
  ws.getCell(3, 1).font = font({ size: 10.5, color: muted })
  ws.getCell(3, 1).alignment = { vertical: 'bottom' }
  if (has) right(3, dateRange(first, last), font({ size: 10.5, color: muted }))
  ws.getRow(4).height = pt(10)
  for (let c = 1; c <= lastCol; c++) ws.getCell(4, c).border = { bottom: L.ink }
  ws.getRow(5).height = pt(8)

  // ---- date header (rows 6–7): months over weeks ----
  const AX1 = 6, AX2 = 7
  ws.getRow(AX1).height = pt(22)
  ws.getRow(AX2).height = pt(22)
  const t = today()
  const todayWeek = weeks.findIndex((w) => t >= w && t <= addDays(w, 6))
  const showToday = input.todayLine !== false && has && todayWeek >= 0
  // The dashed line goes on the week line nearest today (Monday, or the next one from Thursday on).
  const todayCol = showToday ? W0 + todayWeek + ((day(t).getUTCDay() + 6) % 7 >= 4 ? 1 : 0) : -1
  const monthOf = (w: string) => {
    // A week belongs to the month its Monday is in; the first week may start in the month before.
    const m = w.slice(0, 7)
    return w < monthStart ? monthStart.slice(0, 7) : m
  }
  const monthStarts = new Set<number>()
  weeks.forEach((w, i) => { if (i === 0 || monthOf(weeks[i - 1]) !== monthOf(w)) monthStarts.add(W0 + i) })
  // TODAY marker: two cells on the line, like the app's tag; a month name it would cover moves along past it.
  const tagCols = showToday ? [todayCol - 1, todayCol].filter((c) => c >= W0 && c <= lastCol) : []
  weeks.forEach((w, i) => {
    const col = W0 + i
    if (!monthStarts.has(col)) return
    let at = col
    const mEnd = [...monthStarts].filter((c) => c > col).sort((a, b) => a - b)[0] ?? lastCol + 1
    while (tagCols.includes(at) || tagCols.includes(at + 1)) at++
    if (at >= mEnd) return
    const mm = monthOf(w)
    const c = ws.getCell(AX1, at)
    const wide = mEnd - at >= 4
    c.value = wide ? `${MONTHS[+mm.slice(5, 7) - 1]} ${mm.slice(0, 4)}` : MONTHS[+mm.slice(5, 7) - 1]
    c.font = font({ size: 8.5, bold: true })
    c.alignment = { vertical: 'bottom' }
  })
  if (tagCols.length) {
    const [a, b] = [tagCols[0], tagCols[tagCols.length - 1]]
    if (b > a) ws.mergeCells(AX1, a, AX1, b)
    const c = ws.getCell(AX1, a)
    c.value = 'TODAY'
    c.font = font({ size: 7, bold: true, color: C.onAccent })
    c.alignment = { horizontal: 'center', vertical: 'middle' }
    paint(AX1, a, b, C.accent)
  }
  weeks.forEach((w, i) => {
    const c = ws.getCell(AX2, W0 + i)
    c.value = Number(w.slice(8, 10))
    c.font = font({ size: 8, color: muted })
    c.alignment = { horizontal: 'left', vertical: 'middle' }
  })

  // ---- body rows ----
  const BODY = 8
  const stripe = mix(white, ink, 0.03)
  const band = hexOk(C.band, '#f8f7f3')
  let r = BODY
  const barCells = new Set<string>()
  let n = 0 // for stripes: counted afresh under each heading
  /** Row number → its background, its zone (for the outline), and whether a light line goes under it. */
  const bodyRows: { row: number; bg: string; zone?: keyof typeof ZONE; under: boolean; phase: boolean; from: number }[] = []
  /** A name or description: its cell from its level's column to the end of the names, merged so it can wrap. */
  const nameAt = (rr: number, col: number) => { if (col < N) ws.mergeCells(rr, col, rr, N); return ws.getCell(rr, col) }

  rows.forEach((row, i) => {
    const next = rows[i + 1]
    if (row.kind === 'phase' || row.kind === 'group') {
      n = 0
      const ex = ws.getRow(r)
      ex.height = pt(30)
      const sub = row.kind === 'phase' && Boolean((row.phase as Phase & { _sub?: boolean })._sub)
      const name = nameAt(r, sub ? 2 : 1)
      name.value = row.kind === 'phase' ? row.phase.name : row.label
      name.font = font({ size: sub ? 10 : 10.5, bold: true })
      name.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 }
      if (row.kind === 'phase') {
        for (const [c, d] of [[cStart, row.phase.start_date], [cEnd, row.phase.end_date]] as const) {
          const cell = ex.getCell(c)
          cell.value = day(d); cell.numFmt = 'mmm d'; cell.font = font({ size: 8.5, color: muted })
          cell.alignment = { horizontal: 'right', vertical: 'middle' }
        }
      }
      paint(r, 1, lastCol, band)
      bodyRows.push({ row: r, bg: band, under: false, phase: true, from: 1 })
      // The phase's colour as a stripe at the left (the app's coloured tick).
      ws.getCell(r, 1).border = { left: line(row.color, 'thick') }
      if (row.kind === 'phase') bar(r, [row.phase.start_date, row.phase.end_date], row.color, band)
      r++
      return
    }
    if (row.kind === 'zone') {
      n = 0
      const zc = ZONE[row.zone]
      const ex = ws.getRow(r)
      ex.height = pt(20)
      const cell = nameAt(r, startCol(0))
      cell.value = { richText: [
        { text: ZONE_LABEL[row.zone].split('').join(' ') + '   ', font: font({ size: 7, bold: true, color: mix(zc, ink, 0.45) }) },
        { text: String(row.count), font: font({ size: 7, color: mix(mix(zc, ink, 0.45), white, 0.3) }) },
      ] }
      cell.alignment = { horizontal: 'left', vertical: 'middle' }
      paint(r, 1, lastCol, mix(zc, white, 0.72))
      bodyRows.push({ row: r, bg: mix(zc, white, 0.72), zone: row.zone, under: false, phase: false, from: 1 })
      r++
      return
    }
    // A task row (and its description under it).
    const task = row.task
    const done = task.status === 'done' && !pres
    const depth = Math.min(4, task._depth ?? 0)
    const bg = input.stripes && n % 2 === 1 ? stripe : white
    n++
    const heavy = task.kind === 'sheet' || task.kind === 'section'
    const textColor = done ? mix(ink, white, 0.45) : ink
    const title = `${heavy && task.sheet_number ? `${task.sheet_number}  ` : ''}${task.title}`
    const runs: Run[] = parseRuns(title)
    const ex = ws.getRow(r)
    const from = startCol(depth)
    const nameCell = nameAt(r, from)
    const base = { size: 9.5, bold: heavy, color: textColor }
    nameCell.value = runs.some((q) => q.b || q.u)
      ? { richText: runs.map((q) => ({ text: q.t, font: font({ ...base, bold: base.bold || q.b, underline: q.u }) })) }
      : plainText(title)
    nameCell.font = font(base)
    nameCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: Boolean(input.wrap) }
    const nameLines = input.wrap ? Math.min(6, linesFor(plainText(title), roomFrom(from) - 8, 9.5)) : 1
    ex.height = pt(26 + (nameLines - 1) * 14)
    if (WHO) {
      const who = ex.getCell(N + 1)
      who.value = whoLabel(task, input.people) || null
      who.font = font({ size: 8.5, color: done ? mix(muted, white, 0.45) : muted })
      who.alignment = { horizontal: 'right', vertical: 'middle' }
    }
    const s = spanOf(task)
    if (s) {
      for (const [c, d] of [[cStart, task.is_milestone ? null : s[0]], [cEnd, s[1]]] as const) {
        if (!d) continue
        const cell = ex.getCell(c)
        cell.value = day(d); cell.numFmt = 'mmm d'; cell.font = font({ size: 8.5, color: done ? mix(muted, white, 0.45) : muted })
        cell.alignment = { horizontal: 'right', vertical: 'middle' }
      }
    }
    if (bg !== white) paint(r, 1, lastCol, bg)
    // Bars and milestones.
    if (s && task.is_milestone) {
      const k = weeks.findIndex((w) => s[1] >= w && s[1] <= addDays(w, 6))
      if (k >= 0) {
        const m = ex.getCell(W0 + k)
        m.value = '◆'
        m.font = { name: FONT, size: 11, color: { argb: argb(milestoneColor(task.milestone_type, ink, input.milestoneTypes)) } }
        m.alignment = { horizontal: 'center', vertical: 'middle' }
        if (W0 + k + 1 <= lastCol) {
          const d = ex.getCell(W0 + k + 1)
          d.value = shortDate(s[1])
          d.font = font({ size: 8.5, color: muted })
          d.alignment = { horizontal: 'left', vertical: 'middle' }
        }
      }
    } else if (s) {
      const keep = task._rolled ? (done ? 0.5 : 1) : done ? 0.35 : 0.6
      bar(r, s, mix(white, row.color, keep), bg, task._rolled ? 'thick' : 'medium')
    } else if (task.kind === 'item') {
      // A checklist line with no dates of its own: a faint bar across its parent's dates.
      let up = task.parent_id ? byId.get(task.parent_id) : undefined
      let ps: [string, string] | null = null
      for (let k = 0; up && k < 8 && !ps; k++) { ps = spanOf(up); up = up.parent_id ? byId.get(up.parent_id) : undefined }
      if (ps) bar(r, ps, mix(white, row.color, done ? 0.12 : 0.22), bg, 'thick')
    }
    const hasNotes = Boolean(input.notes && task.notes?.trim())
    const lastOfGroup = !next || next.kind !== 'task'
    bodyRows.push({ row: r, bg, zone: row.zone, under: !hasNotes && !pres && !lastOfGroup, phase: false, from })
    r++
    if (hasNotes) {
      const text = plainText(task.notes!.trim())
      const nr = ws.getRow(r)
      const c = nameAt(r, from)
      const noteRuns = parseRuns(task.notes!.trim())
      c.value = noteRuns.some((q) => q.b || q.u)
        ? { richText: noteRuns.map((q) => ({ text: q.t, font: font({ size: 8.5, italic: true, color: muted, bold: q.b, underline: q.u }) })) }
        : text
      c.font = font({ size: 8.5, italic: true, color: muted })
      c.alignment = { horizontal: 'left', wrapText: true, vertical: 'top' }
      // The description hangs just under its name (the task's text sits low in its row), with room below it.
      for (let k = 1; k <= cEnd; k++) {
        const above = ws.getCell(r - 1, k)
        above.alignment = { ...(above.alignment ?? {}), vertical: 'bottom' }
      }
      nr.height = pt(linesFor(text, roomFrom(from) - 8, 8.5, true) * 15 + 10)
      if (bg !== white) paint(r, 1, lastCol, bg)
      bodyRows.push({ row: r, bg, zone: row.zone, under: !pres && !lastOfGroup, phase: false, from })
      r++
    }
  })
  const lastBody = r - 1

  /** A bar: filled week cells, inset from the row by a border in the row's colour above and below. */
  function bar(rr: number, [a, b]: [string, string], color: string, bg: string, inset: 'medium' | 'thick' = 'medium') {
    weeks.forEach((w, k) => {
      if (b < w || a > addDays(w, 6)) return
      const cell = ws.getCell(rr, W0 + k)
      cell.fill = fill(color)
      cell.border = { top: line(bg, inset), bottom: line(bg, inset) }
      barCells.add(`${rr}:${W0 + k}`)
    })
  }

  // ---- lines: weeks and months down the timeline, the light line under each task, the zone outlines ----
  const isBar = (rr: number, c: number) => barCells.has(`${rr}:${c}`)
  const zoneEdge = (z?: keyof typeof ZONE) => (z ? line(mix(ZONE[z], white, 0.7)) : undefined)
  for (const br of bodyRows) {
    const edge = zoneEdge(br.zone)
    for (let c = 1; c <= lastCol; c++) {
      const cell = ws.getCell(br.row, c)
      const b = { ...(cell.border ?? {}) } as Record<string, Border | undefined>
      if (c >= W0 && !isBar(br.row, c)) b.left = c === W0 || monthStarts.has(c) ? L.strong : L.line
      if (c === lastCol) b.right = edge ?? L.line
      if (c === 1 && edge) b.left = edge
      if (br.under && !isBar(br.row, c) && c >= br.from) b.bottom = { style: 'thin', color: { argb: argb(mix(C.line, br.bg, 0.3)) } }
      if (br.phase && !isBar(br.row, c)) b.top = L.line
      cell.border = b
    }
  }
  // The bottom of each zone's outline.
  {
    let k = 0
    for (const br of bodyRows) {
      const nextZone = bodyRows[k + 1]?.zone
      if (br.zone && nextZone !== br.zone) {
        for (let c = 1; c <= lastCol; c++) {
          const cell = ws.getCell(br.row, c)
          if (isBar(br.row, c)) continue
          cell.border = { ...(cell.border ?? {}), bottom: zoneEdge(br.zone) }
        }
      }
      k++
    }
  }
  // Date header lines: months from the top row, weeks from the week row; a strong line under the header.
  for (let c = W0; c <= lastCol; c++) {
    const m = monthStarts.has(c) || c === W0
    if (m) ws.getCell(AX1, c).border = { ...(ws.getCell(AX1, c).border ?? {}), left: L.strong }
    ws.getCell(AX2, c).border = { left: m ? L.strong : L.line, bottom: L.strong }
  }
  for (let c = 1; c < W0; c++) ws.getCell(AX2, c).border = { bottom: L.strong }
  ws.getCell(AX1, lastCol).border = { ...(ws.getCell(AX1, lastCol).border ?? {}), right: L.line }
  ws.getCell(AX2, lastCol).border = { ...(ws.getCell(AX2, lastCol).border ?? {}), right: L.line }
  if (lastBody >= BODY) for (let c = 1; c <= lastCol; c++) {
    const cell = ws.getCell(lastBody, c)
    cell.border = { ...(cell.border ?? {}), bottom: L.strong }
  }
  // Today: a dashed line down the timeline (over the bars, as in the app).
  if (showToday && todayCol <= lastCol) {
    for (let rr = AX2; rr <= lastBody; rr++) {
      const cell = ws.getCell(rr, todayCol)
      cell.border = { ...(cell.border ?? {}), left: line(C.accent, 'mediumDashed') }
    }
  }

  // ---- legend and footer ----
  const fr = lastBody + 2
  ws.getRow(lastBody + 1).height = pt(18)
  ws.getRow(fr).height = pt(20)
  const shownMs = rows.filter((x): x is Extract<Row, { kind: 'task' }> => x.kind === 'task' && x.task.is_milestone)
  const used = input.milestoneTypes.filter((m) => shownMs.some((x) => x.task.milestone_type === m.value))
  const untyped = shownMs.some((x) => !milestoneType(x.task.milestone_type, input.milestoneTypes))
  const legend: { text: string; font: ReturnType<typeof font> }[] = []
  const mark = (sym: string, color: string, label: string) => {
    legend.push({ text: `${sym}  `, font: { ...font({ size: 9.5, color }) } }, { text: `${label}        `, font: font({ size: 8.5, color: muted }) })
  }
  if (untyped) mark('◆', ink, used.length ? 'Other milestone' : 'Milestone')
  for (const m of used) mark('◆', m.color, m.label)
  if (showToday) mark('┆', C.accent, 'Today')
  if (legend.length) {
    ws.mergeCells(fr, 1, fr, Math.max(1, Math.min(W0 + 14, Math.max(W0, lastCol - 15) - 1)))
    const c = ws.getCell(fr, 1)
    c.value = { richText: legend }
    c.alignment = { vertical: 'middle' }
  }
  if (!pres) right(fr, 'Working schedule. Initials show who is assigned.', font({ size: 8.5, color: muted }))

  // A background other than white (the export's Brand tint and the like): everything else in the area takes it too.
  if (white.toLowerCase() !== '#ffffff') {
    for (let rr = 1; rr <= fr + 1; rr++) for (let c = 1; c <= lastCol + 1; c++) {
      const cell = ws.getCell(rr, c)
      if (!cell.fill || (cell.fill as { pattern?: string }).pattern !== 'solid') cell.fill = fill(white)
    }
  }

  // ---- printing: the export's paper and margins, landscape, one page wide, date header on every page ----
  const pg = input.page ?? 'letter'
  const mg = input.margins ?? { t: 0.35, b: 0.35, l: 0.35, r: 0.35 }
  ws.pageSetup = {
    paperSize: (pg === 'letter' ? 1 : 3) as unknown as NonNullable<typeof ws.pageSetup.paperSize>, // 3 = 11 × 17 (used for Arch B too: spreadsheets have no 12 × 18 size)
    orientation: 'landscape',
    fitToPage: true, fitToWidth: 1, fitToHeight: 0,
    margins: { top: mg.t, bottom: mg.b, left: mg.l, right: mg.r, header: 0.2, footer: 0.2 },
    printArea: `A1:${ws.getColumn(lastCol).letter}${fr}`,
    printTitlesRow: `${AX1}:${AX2}`,
    horizontalCentered: true,
  }

  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

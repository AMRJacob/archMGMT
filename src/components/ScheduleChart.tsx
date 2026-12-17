import { useId, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { addDays, formatDate, parseISO, shortDate, toISO, today } from '../lib/dates.ts'
import { phaseColors } from '../lib/colors.ts'
import type { Person, Phase, Project, Task } from '../lib/types.ts'
import type { ShownTask } from '../lib/tree.ts'
import type { ShownPhase } from '../lib/subphases.ts'
import { STUDIO_CHART, type ChartColors } from '../lib/theme.ts'
import { whoLabel } from '../lib/assignees.ts'
import { milestoneColor, milestoneType, milestoneTypesFor, type MilestoneType } from '../lib/milestones.ts'
import { plainText, wrapRuns, type Run } from '../lib/richText.ts'

/**
 * The project schedule as one self-contained SVG: header, timeline, phases, tasks, milestones.
 * The same drawing is shown on screen, printed to PDF and saved as PNG, so exports match the screen.
 * When `editable`, bars can be dragged to move them and their ends dragged to change length.
 */

export type ChartMode = 'working' | 'presentation'

/** Drawing width for exports; on screen the chart takes the width it's given so text stays its normal size. */
export const EXPORT_W = 1400
const M = 40 // outer margin
/** The names column's usual width, in chart units (it can be dragged wider or narrower). */
export const DEFAULT_LABEL = 340
/** The narrowest names column, and the least timeline left beside a wide one, in chart units. */
export const MIN_LABEL = 180
const MIN_TIMELINE = 260
/** The names column width actually used in a drawing this wide. */
export const clampLabel = (w: number, drawingW = EXPORT_W) => Math.round(Math.max(MIN_LABEL, Math.min(drawingW - 2 * M - MIN_TIMELINE, w)))
/** Where the timeline starts across the drawing (outer margin + names column), and the right margin, in chart units. */
export const chartX0 = (labelW = DEFAULT_LABEL) => M + labelW
export const CHART_RIGHT = M
/** The blank border round an exported chart, in chart units: usual, least and most. */
export const DEFAULT_BORDER = M
export const MIN_BORDER = 6
export const MAX_BORDER = 80
/** How far the drawing is cropped (or, negative, widened) on each side for a border, and its width then. */
export const borderCut = (border = DEFAULT_BORDER) => M - Math.max(MIN_BORDER, Math.min(MAX_BORDER, border))
export const drawingWidth = (w: number, border = DEFAULT_BORDER) => w - 2 * borderCut(border)
const HEADER_FULL = 128
const HEADER_BARE = 12
const AXIS = 48
const ROW_PHASE = 36
const ROW_TASK = 26
/** Each extra line of a wrapped task name. */
const LINE_H = 14
/** Each line of a task's notes, shown under its name. */
const NOTE_H = 13
const ROW_ADD = 24
const ROW_ZONE = 20
const FOOTER = 64
const EDGE = 7 // grab width for resizing, in chart units

type Row =
  | { kind: 'phase'; phase: Phase; color: string }
  | { kind: 'task'; task: Task; color: string }
  | { kind: 'group'; label: string; color: string }
  | { kind: 'add'; phase: Phase; color: string }
  /** Working view: the heading of a phase's General Tasks or Sheets zone (its band spans `rows` rows below it). */
  | { kind: 'zone'; phase: Phase; zone: 'general' | 'sheets' | 'manual'; rows: number; color: string }

type DragMode = 'move' | 'start' | 'end'

/** What's under the pointer on the timeline: the day (null over the labels), the phase and the task row, if any. */
/** A spot between two rows in the label column, where the hover "+" adds something. */
export interface ChartSeam {
  phase: Phase
  /** The task row just above the line (null right under a phase or zone heading). */
  above: Task | null
  /** The task row just below the line, if it's in the same phase. */
  below: Task | null
  /** The zone the line sits in (working view), if any. */
  zone: 'general' | 'sheets' | 'manual' | null
  clientX: number
  clientY: number
}

export interface ChartSpot { date: string | null; phase: Phase | null; task: Task | null; clientX: number; clientY: number }
interface Drag { kind: 'phase' | 'task'; id: string; mode: DragMode; x0: number; delta: number; moved: boolean }

/** Zone colours (as in the Overview), used see-through so they sit lightly on any theme. */
const ZONE_GENERAL = '#c98a12'
const ZONE_SHEETS = '#8e3b6e'
const ZONE_MANUAL = '#3f7f6e'

/** Mix two #rrggbb colours: t = 0 gives a, 1 gives b. */
function mixHex(a: string, b: string, t: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) || 0)
  const [x, y] = [p(a), p(b)]
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')
}

function clip(s: string, max: number) {
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

/** How wide a piece of text draws, in px (measured on a canvas in the chart's font; estimated without one). */
let measurer: CanvasRenderingContext2D | null | undefined
function textWidth(text: string, size: number, font: string, italic = false, bold = false): number {
  if (measurer === undefined) {
    try { measurer = document.createElement('canvas').getContext('2d') } catch { measurer = null }
  }
  if (!measurer) return text.length * size * (bold ? 0.56 : 0.52)
  measurer.font = `${italic ? 'italic ' : ''}${bold ? '600 ' : ''}${size}px ${font}`
  return measurer.measureText(text).width
}

/** Cut text to fit, ending in "…". */
function clipTo(text: string, fits: (s: string) => boolean): string {
  if (fits(text)) return text
  let t = text
  while (t.length > 1 && !fits(`${t}…`)) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

function range(a: string, b: string) {
  const y1 = a.slice(0, 4), y2 = b.slice(0, 4)
  return y1 === y2 ? `${shortDate(a)} – ${shortDate(b)}` : `${shortDate(a)}, ${y1} – ${shortDate(b)}, ${y2}`
}

/** Apply a drag to a pair of dates. Dates that are missing stay missing. */
function dragDates(start: string, end: string, mode: DragMode, d: number): [string, string] {
  if (mode === 'move') return [addDays(start, d), addDays(end, d)]
  if (mode === 'start') { const s = addDays(start, d); return [s > end ? end : s, end] }
  const e = addDays(end, d)
  return [start, e < start ? start : e]
}

export default function ScheduleChart({
  project, phases, tasks, people, mode, firmName, svgRef, editable = false,
  onMovePhase, onMoveTask, onOpenTask, onPan, onReorderPhase, onOpenPhase, window: view, showHeader = true, keepOrder = false, colors: C = STUDIO_CHART, onAddAt, onQuickAdd, onSeam, onContextAt, presented = (t: Task) => t.client_visible, width, dayMarks = true, onReorder, setup = false, onTogglePresented, onTogglePhase, zones = true, stickyTop,
  ticks, pageLabel, phaseColorOf, wrap = false, stripes = false, fold, notes = false, labelW = DEFAULT_LABEL, onLabelW,
  border = DEFAULT_BORDER, pageH, sliced = false, todayLine = true, onLegendMilestone,
}: {
  /** On screen: clicking a milestone type in the legend asks to rename it or change its colour for this project. */
  onLegendMilestone?: (type: MilestoneType, at: { x: number; y: number }) => void
  /** The dashed Today line (and its entry in the legend). */
  todayLine?: boolean
  /** Printing with pageH: also draw one page-sized slice of the chart per page (class xp-print-page), for the print. */
  sliced?: boolean
  /** Exports: the blank border round the chart, in chart units (the drawing is cropped or widened round the same chart). */
  border?: number
  /**
   * Exports that continue onto more pages: the height of one printed page, in chart units of the (cropped) drawing.
   * No row is split between pages: a row that wouldn't fit is moved to the next page, where the date header repeats.
   */
  pageH?: number
  /** Width of the names column, in chart units (the timeline takes the rest, so it narrows as this widens). */
  labelW?: number
  /** On screen: the line between the names and the timeline can be dragged; called with the new width when let go. */
  onLabelW?: (w: number) => void
  /** Each task's notes (its description) under its name, in smaller grey text (up to three lines). */
  notes?: boolean
  /** Long task names wrap onto more lines (up to six; the row grows) instead of being cut short. */
  wrap?: boolean
  /** Very light shading on every other task row. */
  stripes?: boolean
  /** Working view on screen: little arrows to open and close phases, and anything with something under it. */
  fold?: { phaseOpen: (id: string) => boolean; shown?: (id: string) => boolean; togglePhase: (id: string) => void; toggleTask: (t: Task) => void }
  /** Phase colours worked out from all of the project's phases (phases can be left out here when subphases are hidden). */
  phaseColorOf?: Map<string, string>
  /** Tick detail to use instead of the one worked out from the window's length (exports split into pages). */
  ticks?: 'month' | 'week' | 'day'
  /** Exports split into pages: "Page 2 of 5", before the schedule's dates on the right. */
  pageLabel?: string
  /** On screen: keep the date header in view while scrolling, this far from the top of the window (CSS length). */
  stickyTop?: string
  /** Working view: General Tasks / Sheets zones (off when the view is filtered to one of them). */
  zones?: boolean
  /** Presentation setup (working view): grey out what the presentation won't show; a click adds or removes it. */
  setup?: boolean
  onTogglePresented?: (t: Task) => void
  onTogglePhase?: (p: Phase) => void
  /**
   * Drag a row's name up or down: before or after another row (becoming its sibling), into a row (the middle of
   * it, becoming its last child), or onto a phase's band (into that phase, at its top level).
   */
  onReorder?: (task: Task, target: Task | null, place: 'before' | 'after' | 'inside', phaseId: string | null) => void
  /** Drag a phase's name up or down among the phases; a click (no drag) opens it. */
  onReorderPhase?: (phase: Phase, target: Phase, side: 'before' | 'after') => void
  onOpenPhase?: (phase: Phase) => void
  /** At day scale (3-month zoom): draw a line and weekday letter for every day and shade weekends. Off: Mondays only. */
  dayMarks?: boolean
  /** Width to draw at, in screen pixels (on screen). Exports leave it out. */
  width?: number
  /** In presentation mode, whether a task is shown (rules plus hand-picked items). */
  presented?: (t: Task) => boolean
  /** Add a task in a phase, starting on a date (from the "+ Add task" rows and double-clicks on empty space). */
  onAddAt?: (phase: Phase, date: string | null) => void
  /** Type a name into the "+ Add task" row: Enter adds it (and leaves the box open for the next one). */
  onQuickAdd?: (phase: Phase, title: string) => void
  /** Hovering the line below or between rows shows a "+"; clicking it asks what to add there. */
  onSeam?: (seam: ChartSeam) => void
  /** Right-click on the chart: the date and row under the pointer. */
  onContextAt?: (at: ChartSpot) => void
  /** Theme colors for the on-screen chart; exports leave this out and get the neutral presentation look. */
  colors?: ChartColors
  project: Project
  phases: Phase[]
  tasks: Task[]
  people: Person[]
  mode: ChartMode
  firmName: string
  /** Called with the drawing's element (exports read it to make the PDF preview and PNG). */
  svgRef?: (el: SVGSVGElement | null) => void
  editable?: boolean
  onMovePhase?: (phase: Phase, start: string, end: string, withTasks: boolean) => void
  onMoveTask?: (task: Task, start: string | null, due: string | null) => void
  onOpenTask?: (task: Task) => void
  /** Show only this date range (zoomed in); bars outside it are cut off at the edges. */
  window?: [string, string]
  /** Called while click-and-hold panning the timeline, with days to move the window by. */
  onPan?: (days: number) => void
  showHeader?: boolean
  /** Tasks are already in tree order (with _depth / _rolled): don't re-sort them. */
  keepOrder?: boolean
}) {
  const HEADER = showHeader ? HEADER_FULL : HEADER_BARE
  const W = width ? Math.max(900, Math.round(width)) : EXPORT_W
  const inner = useRef<SVGSVGElement | null>(null)
  // Each chart's clip area needs its own id: several charts (screen, export pages) share one document.
  const clipId = 'chart-area-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [drag, setDrag] = useState<Drag | null>(null)
  // A row being dragged up or down by its name (a task's or a phase's), and where it would land.
  type Drop = { type: 'task' | 'phase'; id: string; place: 'before' | 'after' | 'inside' }
  const [order, setOrder] = useState<{ what: 'task' | 'phase'; id: string; y0: number; moved: boolean; drop: Drop | null } | null>(null)
  const pan = useRef<{ x0: number; applied: number } | null>(null)
  const wheelAcc = useRef(0)
  const [typing, setTyping] = useState<string | null>(null)
  // Placing an undated task or milestone: press in its row where it should start, drag to set its length.
  const [place, setPlace] = useState<{ id: string; a: string; b: string } | null>(null)
  const [panning, setPanning] = useState(false)
  // Dragging the line between the names and the timeline: the width while dragging (saved when let go).
  const [split, setSplit] = useState<number | null>(null)
  const pres = mode === 'presentation'

  const sorted = [...phases].sort((a, b) => a.sort_order - b.sort_order || a.start_date.localeCompare(b.start_date))
  const byStart = (a: Task, b: Task) =>
    (a.start_date ?? a.due_date ?? '').localeCompare(b.start_date ?? b.due_date ?? '') || a.sort_order - b.sort_order

  const colorOf = phaseColorOf ?? phaseColors(project, sorted)
  const palette = sorted.map((p) => colorOf.get(p.id)!)
  // Sheet work: a sheet or view, or anything under one (parents looked up among the tasks drawn here).
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const sideOf = (t: Task): 'general' | 'sheets' | 'manual' => {
    let cur: Task | undefined = t
    for (let n = 0; cur && n < 12; n++) {
      if (cur.kind === 'sheet') return 'sheets'
      if (cur.kind === 'section') return 'manual'
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined
    }
    return 'general'
  }
  const rows: Row[] = []
  // Closed by hand (working view): a parent phase closed hides its subphases' rows; their milestones show under it.
  const folded = (p: Phase) => !pres && fold && !fold.phaseOpen(p.id)
  const closedParent = (p: Phase): boolean => {
    const par = p.parent_id ? sorted.find((q) => q.id === p.parent_id) : undefined
    return Boolean(par && (folded(par) || closedParent(par)))
  }
  sorted.forEach((phase, i) => {
    if (pres && !phase.client_visible) return
    if (!pres && closedParent(phase)) return
    const color = palette[i]
    rows.push({ kind: 'phase', phase, color })
    const inPhase = (t: Task) => t.phase_id === phase.id
      || Boolean(folded(phase) && t.is_milestone && t.phase_id && sorted.some((q) => q.id === t.phase_id && q.parent_id === phase.id))
    const list = tasks
      .filter((t) => inPhase(t) && (!pres || presented(t)))
      .sort(keepOrder ? () => 0 : byStart)
    if (pres || !zones) list.forEach((task) => rows.push({ kind: 'task', task, color }))
    else {
      // Working view: like the Overview, general tasks first and sheet work after, each in its own zone. Branches stay
      // together (everything under a sheet is sheet work), and each keeps its order.
      for (const zone of ['general', 'sheets', 'manual'] as const) {
        const part = list.filter((t) => sideOf(t) === zone)
        if (!part.length) continue
        rows.push({ kind: 'zone', phase, zone, rows: part.length, color })
        part.forEach((task) => rows.push({ kind: 'task', task, color }))
      }
    }
    // (With the hover "+" between rows, the old "+ Add task" row isn't needed.)
    if (editable && onAddAt && !onSeam && !pres && !setup && (!fold || fold.phaseOpen(phase.id))) rows.push({ kind: 'add', phase, color })
  })
  const loose = tasks.filter((t) => !t.phase_id && (!pres || presented(t))).sort(keepOrder ? () => 0 : byStart)
  if (loose.length) {
    rows.push({ kind: 'group', label: 'No phase', color: '#8b8f94' })
    loose.forEach((task) => rows.push({ kind: 'task', task, color: '#8b8f94' }))
  }

  // Time range: whole months around everything shown (plus a month each side while editing,
  // so bars can be dragged past the current ends). Based on saved dates, so it doesn't jump mid-drag.
  const dates: string[] = []
  for (const r of rows) {
    if (r.kind === 'phase') dates.push(r.phase.start_date, r.phase.end_date)
    if (r.kind === 'task') for (const d of [r.task.start_date, r.task.due_date]) if (d) dates.push(d)
  }
  dates.sort()
  const has = dates.length > 0
  const first = has ? dates[0] : today()
  const last = has ? dates[dates.length - 1] : addDays(today(), 90)
  const pad = editable ? 1 : 0
  const fm = parseISO(first)
  const lm = parseISO(last)
  const start = view ? view[0] : toISO(new Date(Date.UTC(fm.getUTCFullYear(), fm.getUTCMonth() - pad, 1)))
  const end = view ? view[1] : toISO(new Date(Date.UTC(lm.getUTCFullYear(), lm.getUTCMonth() + 1 + pad, 0)))
  const days = (parseISO(end).getTime() - parseISO(start).getTime()) / 86400000 + 1

  const LABEL = clampLabel(split ?? labelW, W)
  const x0 = M + LABEL
  const cw = W - M - x0
  const dayW = cw / days
  const x = (iso: string) => x0 + ((parseISO(iso).getTime() - parseISO(start).getTime()) / 86400000) * dayW
  const xEnd = (iso: string) => x(iso) + dayW

  // ---- dragging ----
  const toChartX = (clientX: number) => {
    const el = inner.current
    if (!el) return 0
    const r = el.getBoundingClientRect()
    return ((clientX - r.left) / r.width) * W
  }
  /** The row and day under a pointer position. */
  const spotAt = (clientX: number, clientY: number): ChartSpot => {
    const el = inner.current
    const r = el?.getBoundingClientRect()
    const cx = toChartX(clientX)
    const cy = r ? ((clientY - r.top) / r.height) * H : 0
    let i = -1
    for (let k = 0; k < rowY.length; k++) if (cy >= rowY[k]) i = k
    const row = i >= 0 && cy < rowsBottom ? rows[i] : null
    const date = cx >= x0 && cx <= x0 + cw ? addDays(start, Math.floor((cx - x0) / dayW)) : null
    const phase = !row ? null : row.kind === 'phase' || row.kind === 'add' || row.kind === 'zone' ? row.phase
      : row.kind === 'task' ? sorted.find((p) => p.id === row.task.phase_id) ?? null : null
    return { date, phase, task: row?.kind === 'task' ? row.task : null, clientX, clientY }
  }
  const startDrag = (e: RPointerEvent, kind: Drag['kind'], id: string, m: DragMode) => {
    if (!editable) return
    e.stopPropagation()
    inner.current?.setPointerCapture(e.pointerId)
    setDrag({ kind, id, mode: m, x0: toChartX(e.clientX), delta: 0, moved: false })
  }
  const toChartY = (clientY: number) => {
    const r = inner.current?.getBoundingClientRect()
    return r ? ((clientY - r.top) / r.height) * H : 0
  }
  /** Pressing a row's name: a click opens it; dragging up or down moves it (see onReorder / onReorderPhase). */
  const startOrder = (e: RPointerEvent, what: 'task' | 'phase', id: string) => {
    if (!editable || e.button !== 0) return
    e.stopPropagation()
    inner.current?.setPointerCapture(e.pointerId)
    setOrder({ what, id, y0: toChartY(e.clientY), moved: false, drop: null })
  }
  const taskById = new Map(tasks.map((t) => [t.id, t]))
  /** Is `t` the row with this id, or under it? (A row can't go inside itself.) */
  const within = (t: Task, id: string) => {
    for (let c: Task | undefined = t, n = 0; c && n < 20; c = c.parent_id ? taskById.get(c.parent_id) : undefined, n++) if (c.id === id) return true
    return false
  }
  /** Where a drag at height `cy` would land. */
  const dropAt = (what: 'task' | 'phase', id: string, cy: number): Drop | null => {
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k], top = rowY[k], h = rowH[k]
      if (cy < top || cy >= top + h) continue
      const f = (cy - top) / h
      if (what === 'phase') {
        if (r.kind !== 'phase' || r.phase.id === id) return null
        return { type: 'phase', id: r.phase.id, place: f < 0.5 ? 'before' : 'after' }
      }
      if (r.kind === 'phase') return { type: 'phase', id: r.phase.id, place: 'inside' }
      if (r.kind !== 'task' || within(r.task, id)) return null
      const holds = r.task.kind !== 'item' && !r.task.is_milestone
      const place = holds ? (f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'inside') : f < 0.5 ? 'before' : 'after'
      return { type: 'task', id: r.task.id, place }
    }
    return null
  }
  const startPan = (e: RPointerEvent) => {
    if (!onPan || e.button !== 0) return
    inner.current?.setPointerCapture(e.pointerId)
    pan.current = { x0: toChartX(e.clientX), applied: 0 }
    setPanning(true)
  }
  const dateAt = (clientX: number) => addDays(start, Math.max(0, Math.floor((toChartX(clientX) - x0) / dayW)))
  const startPlace = (e: RPointerEvent, id: string) => {
    if (!editable || e.button !== 0) return
    e.stopPropagation()
    inner.current?.setPointerCapture(e.pointerId)
    const d = dateAt(e.clientX)
    setPlace({ id, a: d, b: d })
  }
  const onMove = (e: RPointerEvent) => {
    if (split !== null) {
      const w = clampLabel(toChartX(e.clientX) - M, W)
      if (w !== split) setSplit(w)
      return
    }
    if (order) {
      const cy = toChartY(e.clientY)
      const moved = order.moved || Math.abs(cy - order.y0) > 4
      const drop = moved ? dropAt(order.what, order.id, cy) : null
      if (moved !== order.moved || JSON.stringify(drop) !== JSON.stringify(order.drop)) setOrder({ ...order, moved, drop })
      return
    }
    if (place) {
      const b = dateAt(e.clientX)
      if (b !== place.b) setPlace({ ...place, b })
      return
    }
    if (pan.current) {
      // Drag right to see earlier dates, left to see later ones.
      const d = Math.round((toChartX(e.clientX) - pan.current.x0) / dayW)
      if (d !== pan.current.applied) { onPan?.(-(d - pan.current.applied)); pan.current.applied = d }
      return
    }
    if (!drag) return
    const dx = toChartX(e.clientX) - drag.x0
    const delta = Math.round(dx / dayW)
    const moved = drag.moved || Math.abs(dx) > 4
    if (delta !== drag.delta || moved !== drag.moved) setDrag({ ...drag, delta, moved })
  }
  const endDrag = () => {
    if (split !== null) { const w = split; setSplit(null); if (w !== clampLabel(labelW, W)) onLabelW?.(w); return }
    if (order) {
      const o = order
      setOrder(null)
      if (o.what === 'phase') {
        const ph = phases.find((x) => x.id === o.id)
        if (!ph) return
        if (!o.moved) { onOpenPhase?.(ph); return }
        const tp = o.drop ? phases.find((x) => x.id === o.drop!.id) : undefined
        if (tp && o.drop!.place !== 'inside') onReorderPhase?.(ph, tp, o.drop!.place as 'before' | 'after')
        return
      }
      const t = taskById.get(o.id)
      if (!t) return
      if (!o.moved) { onOpenTask?.(t); return }
      if (!o.drop) return
      if (o.drop.type === 'phase') { onReorder?.(t, null, 'inside', o.drop.id); return }
      const target = taskById.get(o.drop.id)
      if (target) onReorder?.(t, target, o.drop.place, target.phase_id)
      return
    }
    if (place) {
      const pl = place
      setPlace(null)
      const t = tasks.find((x) => x.id === pl.id)
      if (!t) return
      const [a, b] = pl.a <= pl.b ? [pl.a, pl.b] : [pl.b, pl.a]
      // A click places a week (or the milestone's day); a drag sets the span.
      if (t.is_milestone) onMoveTask?.(t, null, pl.a)
      else onMoveTask?.(t, a, a === b ? addDays(a, 4) : b)
      return
    }
    if (pan.current) { pan.current = null; setPanning(false); return }
    if (!drag) return
    const d = drag
    setDrag(null)
    if (d.kind === 'task') {
      const t = tasks.find((x) => x.id === d.id)
      if (!t) return
      if (!d.moved) { onOpenTask?.(t); return }
      if (!d.delta) return
      const s0 = t.start_date ?? t.due_date!, e0 = t.due_date ?? t.start_date!
      const [s, e] = dragDates(s0, e0, t.is_milestone || (t as ShownTask)._rolled ? 'move' : d.mode, d.delta)
      onMoveTask?.(t, t.start_date ? s : null, t.due_date ? e : null)
    } else {
      const p = phases.find((x) => x.id === d.id)
      if (!p || !d.moved || !d.delta) return
      const [s, e] = dragDates(p.start_date, p.end_date, d.mode, d.delta)
      onMovePhase?.(p, s, e, d.mode === 'move')
    }
  }

  /** A phase moving with a drag in progress: the dragged phase, or a subphase of a dragged parent. */
  const parentOfPhase = new Map(sorted.filter((p) => p.parent_id).map((p) => [p.id, p.parent_id!]))
  const carried = (phaseId: string | null) =>
    Boolean(phaseId && drag?.kind === 'phase' && drag.mode === 'move' && parentOfPhase.get(phaseId) === drag.id)
  /** Dates to draw, including any drag in progress (moving a phase carries its tasks, and a parent its subphases). */
  const phaseDates = (p: Phase): [string, string] =>
    drag?.kind === 'phase' && (drag.id === p.id || carried(p.id)) ? dragDates(p.start_date, p.end_date, drag.id === p.id ? drag.mode : 'move', drag.delta) : [p.start_date, p.end_date]
  const taskDates = (t: Task): [string | null, string | null] => {
    const s0 = t.start_date ?? t.due_date, e0 = t.due_date ?? t.start_date
    if (!s0 || !e0) return [null, null]
    let d = 0, m: DragMode = 'move'
    if (drag?.kind === 'task' && drag.id === t.id) { d = drag.delta; m = t.is_milestone || (t as ShownTask)._rolled ? 'move' : drag.mode }
    else if (drag?.kind === 'phase' && drag.mode === 'move' && (drag.id === t.phase_id || carried(t.phase_id))) d = drag.delta
    return d ? dragDates(s0, e0, m, d) : [s0, e0]
  }
  const dragging = (kind: Drag['kind'], id: string) => drag?.moved && drag.kind === kind && drag.id === id

  // ---- axis ----
  // Tick detail follows the zoom: days at about 3 months, weeks at about 6, months beyond.
  const scale: 'month' | 'week' | 'day' = ticks ?? (view ? (days <= 100 ? 'day' : days <= 200 ? 'week' : 'month') : 'month')
  // When the grid is drawn only on Mondays (week ticks, or day ticks without day marks), a month's line goes on the
  // first Monday of that month, so it sits on a week line and each week sits under the month it starts in.
  const weekGrid = scale === 'week' || (scale === 'day' && !dayMarks)
  const monthEdge = (iso: string) => weekGrid ? addDays(iso, (8 - parseISO(iso).getUTCDay()) % 7) : iso
  const months: { x1: number; x2: number; label: string; year: number; month: number }[] = []
  // (Start a month early: on a week grid the days before this month's first Monday still belong to the last one.)
  const m0 = parseISO(start.slice(0, 8) + '01')
  for (let d = new Date(Date.UTC(m0.getUTCFullYear(), m0.getUTCMonth() - 1, 1)); toISO(d) <= end; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    const a = monthEdge(toISO(d)), b = monthEdge(toISO(next))
    if (a > end || b <= start) continue
    months.push({
      x1: Math.max(x0, x(a)), x2: b > end ? x0 + cw : x(b),
      label: d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }),
      year: d.getUTCFullYear(), month: d.getUTCMonth(),
    })
  }
  const monthW = months.length ? cw / months.length : cw
  const years = months.reduce<{ year: number; x1: number; x2: number }[]>((acc, m) => {
    const lastY = acc[acc.length - 1]
    if (lastY && lastY.year === m.year) lastY.x2 = m.x2
    else acc.push({ year: m.year, x1: m.x1, x2: m.x2 })
    return acc
  }, [])

  const dayList: string[] = []
  if (scale !== 'month') for (let d = start; d <= end; d = addDays(d, 1)) dayList.push(d)
  const dow = (iso: string) => parseISO(iso).getUTCDay()

  const axisTop = HEADER
  const daily = scale === 'day' && dayMarks
  const rowsTop = axisTop + (daily ? AXIS + 12 : AXIS)
  // Task names: one line cut short, or (wrap on) up to six lines with the row growing to fit.
  const depthOf = (t: Task) => Math.min(4, (t as ShownTask)._depth ?? 0)
  const nameOf = (t: Task) => `${(t.kind === 'sheet' || t.kind === 'section') && t.sheet_number ? `${t.sheet_number}  ` : ''}${t.title}`
  const wrapping = wrap
  /** What shows at the right of the name column: who's on it (working view) or its dates (presentation). */
  const rightOf = (task: Task, ts: string | null, te: string | null) => pres
    ? (task.is_milestone ? (te ? formatDate(te) : '') : ts && te ? range(ts, te) : '')
    : whoLabel(task, people)
  /** The room a task's name and notes have: from where its name starts to the text at the right of the column. */
  const roomFor = (t: Task) => {
    const r = rightOf(t, t.start_date ?? t.due_date, t.due_date ?? t.start_date)
    return (x0 - 14) - (M + 30 + depthOf(t) * 14) - (r ? textWidth(r, 11, C.font) + 12 : 0) - 4
  }
  // (Names keep their **bold** and __underline__ marks; sheet and section names are already semibold.)
  const names = rows.map((r): Run[][] => {
    if (r.kind !== 'task') return []
    const room = roomFor(r.task)
    const heavy = r.task.kind === 'sheet' || r.task.kind === 'section'
    const w = (q: Run) => textWidth(q.t, 12.5, C.font, false, heavy || q.b) * (heavy && q.b ? 1.03 : 1)
    const lines = wrapRuns(nameOf(r.task), w, room, wrapping ? 6 : 1)
    return lines.length ? lines : [[]]
  })
  // Notes under the name, in smaller type across the same room, in full (**bold** and __underline__ kept).
  const noteW = (q: Run) => textWidth(q.t, 11, C.font, true, q.b)
  const noteLines = rows.map((r): Run[][] => {
    if (!notes || r.kind !== 'task' || !r.task.notes?.trim()) return []
    const room = roomFor(r.task)
    return wrapRuns(r.task.notes.trim(), noteW, room, 100) // the whole description, however long
  })
  /** The name block's height: the bar and dates line up with it, the notes sit below. */
  const nameH = rows.map((r, i) => r.kind === 'task' ? ROW_TASK + (names[i].length - 1) * LINE_H : 0)
  const rowH = rows.map((r, i) => r.kind === 'task' ? nameH[i] + (noteLines[i].length ? noteLines[i].length * NOTE_H + 4 : 0) : r.kind === 'add' ? ROW_ADD : r.kind === 'zone' ? ROW_ZONE : ROW_PHASE)
  // Alternate shading: counted afresh under each phase and zone heading, so each group starts unshaded.
  const shaded: boolean[] = []
  {
    let n = 0
    for (const r of rows) {
      if (r.kind !== 'task') { n = 0; shaded.push(false); continue }
      shaded.push(stripes && n % 2 === 1)
      n++
    }
  }
  const folding = Boolean(fold && editable && !pres && !setup)
  // The border: the drawing is cropped (or widened) round the same chart. Above and below, a little less is taken off,
  // so the title and the legend are never cut.
  const cut = borderCut(border)
  const viewX = cut, viewW = W - 2 * cut
  const viewY = Math.min(cut, 30), cutBottom = Math.min(cut, 22)
  // Continuing onto more pages: rows don't straddle a page break. One that would is moved to the next page, which
  // starts with a copy of the date header; the space left at the bottom of the page is left blank.
  const pageAt = (yy: number) => (pageH ? Math.floor((yy - viewY) / pageH) : 0)
  const headH = rowsTop - axisTop
  const pageTops: number[] = [] // where each continued page starts (its date header goes here)
  const rowY: number[] = []
  let y = rowsTop
  const fitOnPage = (h: number) => {
    if (!pageH || h > pageH - headH) return
    const p = pageAt(y)
    const limit = viewY + (p + 1) * pageH - 1.5 // a little slack for rounding in the print
    if (y + h > limit) { const top = viewY + (p + 1) * pageH; pageTops.push(top); y = top + headH }
  }
  rows.forEach((_, i) => { fitOnPage(rowH[i]); rowY.push(y); y += rowH[i] })
  const rowsBottom = y
  // The legend and footer stay together too (no date header above them on a new page).
  let footY = rowsBottom
  if (pageH && pageAt(rowsBottom) !== pageAt(rowsBottom + FOOTER - cutBottom - 1)) footY = viewY + (pageAt(rowsBottom) + 1) * pageH
  const H = footY + FOOTER
  /** The page break above each continued page: from the last row on the page before to the top of the next page. */
  const gaps = pageTops.map((top) => {
    let last = rowsTop
    for (let k = 0; k < rowY.length; k++) if (rowY[k] < top) last = Math.max(last, rowY[k] + rowH[k])
    return { from: last, top }
  })
  if (footY !== rowsBottom) gaps.push({ from: rowsBottom, top: footY })

  const t = today()
  const showToday = todayLine && has && t >= start && t <= end

  // Legend: one diamond per kind of milestone actually on the chart, then Today.
  const shownMilestones = rows.filter((r): r is Extract<Row, { kind: 'task' }> => r.kind === 'task' && r.task.is_milestone)
  // This project's own names and colours for the types, if it has given them any.
  const msTypes = milestoneTypesFor(project)
  const usedTypes = msTypes.filter((m) => shownMilestones.some((r) => r.task.milestone_type === m.value))
  const untyped = shownMilestones.some((r) => !milestoneType(r.task.milestone_type, msTypes))
  const legendMarks: { key: string; kind: 'diamond' | 'today'; color: string; label: string; x: number }[] = []
  {
    let lx = 172
    const push = (key: string, kind: 'diamond' | 'today', color: string, label: string) => {
      legendMarks.push({ key, kind, color, label, x: lx })
      lx += 18 + label.length * 6.3 + 20
    }
    if (untyped) push('ms', 'diamond', C.ink, usedTypes.length ? 'Other milestone' : 'Milestone')
    for (const m of usedTypes) push(m.value, 'diamond', m.color, m.label)
    if (showToday) push('today', 'today', C.accent, 'Today')
  }

  /** Invisible grab areas over a bar: middle moves, ends resize. */
  const handles = (kind: Drag['kind'], id: string, bx: number, bw: number, top: number, h: number, resizable: boolean) => {
    if (!editable) return null
    const ew = resizable ? Math.min(EDGE, bw / 3) : 0
    return (
      <g className="handles" style={{ touchAction: 'none' }}>
        <rect x={bx + ew} y={top} width={Math.max(4, bw - 2 * ew)} height={h} fill="transparent"
          style={{ cursor: drag ? 'grabbing' : 'grab' }} data-drag={`${kind}:${id}:move`} onPointerDown={(e) => startDrag(e, kind, id, 'move')} />
        {resizable && (
          <>
            <rect x={bx - 3} y={top} width={ew + 3} height={h} fill="transparent" style={{ cursor: 'ew-resize' }} data-drag={`${kind}:${id}:start`}
              onPointerDown={(e) => startDrag(e, kind, id, 'start')} />
            <rect x={bx + bw - ew} y={top} width={ew + 3} height={h} fill="transparent" style={{ cursor: 'ew-resize' }} data-drag={`${kind}:${id}:end`}
              onPointerDown={(e) => startDrag(e, kind, id, 'end')} />
          </>
        )}
      </g>
    )
  }
  /** A small open / close arrow, tinted from the row's own background so it stays quiet. */
  const foldArrow = (cx: number, cy: number, open: boolean, bg: string, onClick: () => void, title: string) => (
    <g className="fold-arrow" style={{ cursor: 'pointer' }} onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); onClick() }}>
      <title>{title}</title>
      <rect x={cx - 8} y={cy - 8} width={16} height={16} fill="transparent" />
      <path d={open ? `M${cx - 4} ${cy - 2} L${cx + 4} ${cy - 2} L${cx} ${cy + 3} Z` : `M${cx - 2} ${cy - 4} L${cx + 3} ${cy} L${cx - 2} ${cy + 4} Z`}
        fill={mixHex(bg, C.ink, 0.3)} />
    </g>
  )
  const dragLabel = (bx: number, bw: number, cy: number, text: string) => (
    <g pointerEvents="none">
      <rect x={bx + bw + 8} y={cy - 10} width={text.length * 6.6 + 14} height={20} rx={4} fill={C.ink} />
      <text x={bx + bw + 15} y={cy + 4} fontSize={11.5} fontWeight={600} fill={C.bg}>{text}</text>
    </g>
  )

  const axisEl = (
    <>
      {/* Timeline axis */}
      {scale === 'month' ? (
        <>
          {years.map((yr) => (
            <text key={yr.year} x={Math.max(yr.x1, x0) + 6} y={axisTop + 16} fontSize={11} fontWeight={600} fill={C.ink}>{yr.year}</text>
          ))}
          {months.map((m) => (
            <g key={`${m.year}-${m.month}`}>
              <line x1={m.x1} x2={m.x1} y1={m.month === 0 || m.x1 === x0 ? axisTop + 2 : axisTop + 24} y2={rowsBottom} stroke={m.month === 0 ? C.lineStrong : C.line} strokeWidth={1} />
              <text x={(m.x1 + m.x2) / 2} y={axisTop + 38} fontSize={11} fill={C.muted} textAnchor="middle">
                {monthW >= 30 ? m.label : m.label[0]}
              </text>
            </g>
          ))}
        </>
      ) : (
        <>
          {scale === 'day' && !dayMarks && dayList.filter((d) => dow(d) === 1).map((d) => (
            <g key={d}>
              <line x1={x(d)} x2={x(d)} y1={axisTop + 22} y2={rowsBottom} stroke={C.lineStrong} />
              <text x={x(d) + 3} y={axisTop + 36} fontSize={10.5} fontWeight={500} fill={C.ink}>{parseISO(d).getUTCDate()}</text>
            </g>
          ))}
          {daily && dayList.map((d) => {
            // Days: a line per day, the date on each Monday, and a weekday letter under every day.
            const w = dow(d)
            const weekend = w === 0 || w === 6
            return (
              <g key={d}>
                <line x1={x(d)} x2={x(d)} y1={w === 1 ? axisTop + 22 : axisTop + 42} y2={rowsBottom} stroke={w === 1 ? C.lineStrong : C.lineFaint} />
                {w === 1 && <text x={x(d) + 3} y={axisTop + 36} fontSize={10.5} fontWeight={500} fill={C.ink}>{parseISO(d).getUTCDate()}</text>}
                <text x={x(d) + dayW / 2} y={axisTop + 54} fontSize={9} fill={weekend ? C.faint : C.muted} textAnchor="middle">
                  {'SMTWTFS'[w]}
                </text>
              </g>
            )
          })}
          {scale === 'week' && dayList.filter((d) => dow(d) === 1).map((d) => (
            <g key={d}>
              <line x1={x(d)} x2={x(d)} y1={axisTop + 26} y2={rowsBottom} stroke={C.line} />
              <text x={x(d) + 4} y={axisTop + 39} fontSize={10.5} fill={C.muted}>{parseISO(d).getUTCDate()}</text>
            </g>
          ))}
          {months.map((m) => (
            <g key={`${m.year}-${m.month}`}>
              <line x1={m.x1} x2={m.x1} y1={axisTop + 2} y2={rowsBottom} stroke={C.lineStrong} />
              {m.x2 - m.x1 > 34 && (
                <text x={showToday && x(t) >= m.x1 - 24 && x(t) < m.x1 + 90 ? Math.max(m.x1 + 6, x(t) + 28) : m.x1 + 6}
                  y={axisTop + 16} fontSize={11} fontWeight={600} fill={C.ink}>
                  {m.x2 - m.x1 > 90 ? `${m.label} ${m.year}` : m.label}
                </text>
              )}
            </g>
          ))}
        </>
      )}
      <line x1={x0 + cw} x2={x0 + cw} y1={axisTop + 2} y2={rowsBottom} stroke={C.line} />
      <line x1={M} x2={W - M} y1={rowsTop} y2={rowsTop} stroke={C.lineStrong} />

    </>
  )
  const todayEl = (
    <>
      {showToday && (
        <g pointerEvents="none">
          <line x1={x(t)} x2={x(t)} y1={axisTop + 22} y2={rowsBottom} stroke={C.accent} strokeWidth={1.4} strokeDasharray="4 3" />
          <rect x={x(t) - 22} y={axisTop + 4} width={44} height={16} rx={8} fill={C.accent} />
          <text x={x(t)} y={axisTop + 16} fontSize={10} fontWeight={600} fill={C.onAccent} textAnchor="middle">TODAY</text>
        </g>
      )}
    </>
  )
  // On screen (working view), a copy of the date header stays at the top of the window while scrolling down.
  const px = width ? width / W : 1 // screen pixels per chart unit
  const stickyAxis = stickyTop !== undefined && !pres && (
    <div className="chart-sticky" style={{ top: `calc(${stickyTop} - ${axisTop * px}px)` }} aria-hidden="true">
      <svg viewBox={`0 ${axisTop - 2} ${W} ${rowsTop - axisTop + 3}`} width="100%" style={{ display: 'block', position: 'absolute', top: (axisTop - 2) * px, left: 0 }}
        fontFamily={C.font} pointerEvents="none">
        <rect x={0} y={axisTop - 2} width={W} height={rowsTop - axisTop + 3} fill={C.bg} />
        {axisEl}
        {todayEl}
      </svg>
    </div>
  )

  // The drawing itself, shared by the chart and (printing a schedule that continues) each page's slice of it.
  // (Each copy gets its own clip ids: a clip inside the hidden whole drawing wouldn't apply to a page's copy.)
  const body = (sfx = '') => {
    const cid = clipId + sfx
    return (
    <>
      <rect x={-W} y={-W} width={3 * W} height={H + 2 * W} fill={C.bg} />

      {/* Header */}
      {showHeader && <>
      <text x={M} y={44} fontSize={12} fontWeight={600} letterSpacing={2.4} fill={C.accent}>{firmName.toUpperCase()}</text>
      <text x={M} y={80} fontSize={28} fontWeight={600} fill={C.ink}>{clip(project.name, 60)}</text>
      <text x={M} y={106} fontSize={14} fill={C.muted}>
        {[project.number, project.client].filter(Boolean).join('  ·  ') || ' '}
      </text>
      <text x={W - M} y={44} fontSize={12} fontWeight={600} letterSpacing={2.4} fill={C.muted} textAnchor="end">
        {pres ? 'PROJECT SCHEDULE' : 'WORKING SCHEDULE'}
      </text>
      <text x={W - M} y={80} fontSize={14} fill={C.ink} textAnchor="end">Prepared {formatDate(t)}</text>
      {(has || pageLabel) && <text x={W - M} y={106} fontSize={14} fill={C.muted} textAnchor="end">{[pageLabel, has ? range(first, last) : null].filter(Boolean).join('  ·  ')}</text>}
      <line x1={M} x2={W - M} y1={HEADER - 8} y2={HEADER - 8} stroke={C.ink} strokeWidth={1.2} />
      </>}
      <defs><clipPath id={cid}><rect x={x0} y={0} width={cw} height={100000} /></clipPath></defs>

      {axisEl}

      {/* Rows: backgrounds and labels first, bars on top */}
      {rows.map((r, i) => {
        const ry = rowY[i]
        if (r.kind === 'group' || r.kind === 'phase') {
          const label = r.kind === 'phase' ? r.phase.name : r.label
          const sub = r.kind === 'phase' && Boolean((r.phase as ShownPhase)._sub)
          const [ps, pe] = r.kind === 'phase' ? phaseDates(r.phase) : ['', '']
          return (
            <g key={i}>
              <rect x={M} y={ry} width={W - 2 * M} height={ROW_PHASE} fill={C.band} />
              <line x1={M} x2={W - M} y1={ry} y2={ry} stroke={C.line} />
              <rect x={M + (sub ? 14 : 0)} y={ry + 8} width={4} height={ROW_PHASE - 16} rx={2} fill={r.color} />
              {folding && r.kind === 'phase' && foldArrow(M + (sub ? 28 : 14) + 4, ry + ROW_PHASE / 2, fold!.phaseOpen(r.phase.id), C.band,
                () => fold!.togglePhase(r.phase.id), fold!.phaseOpen(r.phase.id) ? `Close ${r.phase.name}: show only its milestones` : `Open ${r.phase.name}`)}
              <text x={M + (sub ? 28 : 14) + (folding ? 14 : 0)} y={ry + 23} fontSize={sub ? 13 : 14} fontWeight={sub ? 500 : 600} fill={C.ink}
                opacity={r.kind === 'phase' && order?.moved && order.what === 'phase' && order.id === r.phase.id ? 0.4 : 1}
                style={r.kind === 'phase' && editable && (onReorderPhase || onOpenPhase) ? { cursor: order?.moved ? 'grabbing' : onReorderPhase ? 'grab' : 'pointer' } : undefined}
                onPointerDown={r.kind === 'phase' && editable && (onReorderPhase || onOpenPhase) ? (e) => startOrder(e, 'phase', r.phase.id) : undefined}>
                {r.kind === 'phase' && editable && onOpenPhase && <title>{`${r.phase.name}: click to edit, drag up or down to reorder`}</title>}
                {(() => {
                // Cut to the room left of its dates (the column can be narrowed).
                const room = (x0 - 14) - (M + (sub ? 28 : 14) + (folding ? 14 : 0)) - (r.kind === 'phase' ? textWidth(`${shortDate(ps)} – ${shortDate(pe)}`, 11, C.font) + 12 : 0)
                return clipTo(label, (q) => textWidth(q, sub ? 13 : 14, C.font) * (sub ? 1.03 : 1.06) <= room)
              })()}
              </text>
              {r.kind === 'phase' && (
                <text x={x0 - 14} y={ry + 23} fontSize={11} fill={C.muted} textAnchor="end">{`${shortDate(ps)} – ${shortDate(pe)}`}</text>
              )}
            </g>
          )
        }
        if (r.kind === 'zone') {
          // An outline round the zone across the whole schedule (no fill), with a little gap between zones, and the heading.
          const zc = r.zone === 'sheets' ? ZONE_SHEETS : r.zone === 'manual' ? ZONE_MANUAL : ZONE_GENERAL
          const zl = r.zone === 'sheets' ? 'SHEETS' : r.zone === 'manual' ? 'PROJECT MANUAL' : 'GENERAL TASKS'
          // Its outline, in a piece on each page it reaches (rows moved to a new page start a new piece).
          const pieces: [number, number][] = []
          for (let k = i; k <= i + r.rows && k < rows.length; k++) {
            const top = rowY[k], bot = rowY[k] + rowH[k]
            const lastP = pieces[pieces.length - 1]
            if (lastP && Math.abs(lastP[1] - top) < 0.5) lastP[1] = bot
            else pieces.push([top, bot])
          }
          return (
            <g key={i} pointerEvents="none">
              {pieces.map(([a, b], k) => (
                <rect key={k} x={M} y={a + (k ? 0 : 3)} width={W - 2 * M} height={b - a - (k ? 3 : 6)} rx={4} fill="none" stroke={zc} strokeOpacity={0.3} />
              ))}
              {/* The zone's title: a muted band across the whole chart, lettered in a deeper shade of the same colour. */}
              <path d={`M${M} ${ry + 7} a4 4 0 0 1 4 -4 H${W - M - 4} a4 4 0 0 1 4 4 V${ry + ROW_ZONE - 1} H${M} Z`} fill={mixHex(zc, C.bg, 0.72)} />
              <text x={M + 30} y={ry + 15} fontSize={9.5} fontWeight={700} letterSpacing={1.1} fill={mixHex(zc, C.ink, 0.45)}>{zl}</text>
              <text x={M + 30 + (r.zone === 'sheets' ? 54 : r.zone === 'manual' ? 108 : 100)} y={ry + 15} fontSize={9.5} fill={mixHex(zc, C.ink, 0.45)} fillOpacity={0.7}>{r.rows}</text>
            </g>
          )
        }
        if (r.kind === 'add') {
          const phase = r.phase
          return (
            typing === phase.id && onQuickAdd ? (
              <foreignObject key={i} x={M + 24} y={ry + 2} width={x0 - M - 34} height={ROW_ADD - 4}>
                <input className="chart-type" autoFocus placeholder="Task name — Enter to add, Esc to stop"
                  onKeyDown={(e) => {
                    const el = e.currentTarget
                    if (e.key === 'Enter') { const v = el.value.trim(); if (v) { onQuickAdd(phase, v); el.value = '' } else setTyping(null) }
                    if (e.key === 'Escape') { el.value = ''; setTyping(null) }
                  }}
                  onBlur={(e) => { const v = e.currentTarget.value.trim(); if (v) onQuickAdd(phase, v); setTyping(null) }} />
              </foreignObject>
            ) : (
            <g key={i} className="chart-add" style={{ cursor: 'pointer' }} onClick={() => (onQuickAdd ? setTyping(phase.id) : onAddAt?.(phase, null))}>
              <rect x={M} y={ry} width={x0 - M} height={ROW_ADD} fill="transparent" />
              <text x={M + 30} y={ry + 16} fontSize={12} fill={C.muted}>+ Add task</text>
            </g>
            )
          )
        }
        const task = r.task
        const cy = ry + nameH[i] / 2
        const [ts, te] = taskDates(task)
        const lines = names[i]
        const tx = M + 30 + depthOf(task) * 14
        const right = rightOf(task, ts, te)
        return (
          <g key={i} opacity={task.status === 'done' && !pres ? 0.55 : 1}>
            {/* Working view: a very light line under each task, across the whole chart, to follow the row. */}
            {shaded[i] && <rect x={M} y={ry} width={W - 2 * M} height={rowH[i]} fill={C.ink} opacity={0.03} pointerEvents="none" />}
            {!pres && rows[i + 1]?.kind === 'task' && <line x1={M + 24} x2={W - M - 4} y1={ry + rowH[i] - 0.5} y2={ry + rowH[i] - 0.5} stroke={C.line} strokeOpacity={0.7} pointerEvents="none" />}
            {folding && (task as ShownTask)._fold && foldArrow(tx - 10, cy, (task as ShownTask)._fold === 'open', shaded[i] ? mixHex(C.bg, C.ink, 0.03) : C.bg,
              () => fold!.toggleTask(task), (task as ShownTask)._fold === 'open' ? 'Close: hide what’s under it' : 'Open: show what’s under it')}
            <text x={tx} y={cy + 4 - ((lines.length - 1) * LINE_H) / 2} fontSize={12.5} fill={C.ink}
              fontWeight={task.kind === 'sheet' || task.kind === 'section' ? 600 : 400}
              opacity={order?.moved && order.id === task.id ? 0.4 : 1}
              style={editable ? { cursor: order?.moved ? 'grabbing' : onReorder ? 'grab' : 'pointer' } : undefined}
              onPointerDown={editable && onReorder ? (e) => startOrder(e, 'task', task.id) : undefined}
              onClick={editable && !onReorder ? () => onOpenTask?.(task) : undefined}>
              {lines.map((l, k) => (
                <tspan key={k} x={tx} dy={k ? LINE_H : 0}>
                  {l.map((q, j) => (q.b || q.u
                    ? <tspan key={j} fontWeight={q.b ? (task.kind === 'sheet' || task.kind === 'section' ? 750 : 600) : undefined} textDecoration={q.u ? 'underline' : undefined}>{q.t}</tspan>
                    : q.t))}
                </tspan>
              ))}
            </text>
            <text x={x0 - 14} y={cy + 4 - ((lines.length - 1) * LINE_H) / 2} fontSize={11} fill={C.muted} textAnchor="end">{right}</text>
            {noteLines[i].length > 0 && (
              <text x={tx} y={ry + nameH[i] + 7} fontSize={11} fontStyle="italic" fill={C.muted} pointerEvents="none">
                {noteLines[i].map((l, k) => (
                  <tspan key={k} x={tx} dy={k ? NOTE_H : 0}>
                    {l.map((q, j) => (q.b || q.u
                      ? <tspan key={j} fontWeight={q.b ? 600 : undefined} textDecoration={q.u ? 'underline' : undefined}>{q.t}</tspan>
                      : q.t))}
                  </tspan>
                ))}
              </text>
            )}
          </g>
        )
      })}

      {order?.moved && order.drop && (() => {
        const d = order.drop
        const k = rows.findIndex((r) => d.type === 'phase' ? r.kind === 'phase' && r.phase.id === d.id : r.kind === 'task' && r.task.id === d.id)
        if (k < 0) return null
        const r = rows[k]
        const name = r.kind === 'phase' ? r.phase.name : r.kind === 'task' ? plainText(r.task.title) : ''
        if (d.place === 'inside') {
          // Into a row (or a phase): an outline round it and a tag saying so.
          const tag = `Into “${name.slice(0, 32)}${name.length > 32 ? '…' : ''}”`
          const tw = textWidth(tag, 11, C.font) + 16
          return (
            <g pointerEvents="none">
              <rect x={M + 2} y={rowY[k] + 1} width={W - 2 * M - 4} height={rowH[k] - 2} rx={4} fill={C.accent} fillOpacity={0.07} stroke={C.accent} strokeWidth={2} />
              <rect x={x0 - tw - 6} y={rowY[k] + rowH[k] / 2 - 9} width={tw} height={18} rx={9} fill={C.accent} />
              <text x={x0 - 6 - tw / 2} y={rowY[k] + rowH[k] / 2 + 4} fontSize={11} fontWeight={600} fill={C.onAccent} textAnchor="middle">{tag}</text>
            </g>
          )
        }
        const ly = d.place === 'before' ? rowY[k] : rowY[k] + rowH[k]
        const lx = d.type === 'phase' ? M : M + 24 + (r.kind === 'task' ? depthOf(r.task) * 14 : 0)
        return <g pointerEvents="none"><line x1={lx} x2={W - M} y1={ly} y2={ly} stroke={C.accent} strokeWidth={2} /><circle cx={lx} cy={ly} r={3.5} fill={C.accent} /></g>
      })()}
      {daily && (
        <g pointerEvents="none">
          {dayList.filter((d) => dow(d) === 0 || dow(d) === 6).map((d) => (
            <rect key={d} x={x(d)} y={rowsTop} width={dayW} height={rowsBottom - rowsTop} fill={C.ink} opacity={0.035} />
          ))}
        </g>
      )}
      {onPan && (
        <rect x={x0} y={axisTop} width={cw} height={rowsBottom - axisTop} fill="transparent"
          style={{ cursor: panning ? 'grabbing' : 'grab' }} data-pan="1" onPointerDown={startPan} />
      )}
      <g clipPath={view ? `url(#${cid})` : undefined}>
      {rows.map((r, i) => {
        const ry = rowY[i]
        if (r.kind === 'phase') {
          const [ps, pe] = phaseDates(r.phase)
          const bx = x(ps), bw = Math.max(2, xEnd(pe) - bx)
          // A phase with subphases takes its dates from them: it moves (carrying them) but doesn't resize. While its
          // subphases show, its bar is a thin summary line over theirs.
          const kids = (r.phase as ShownPhase)._kids ?? 0
          const summary = kids > 0 && r.phase.show_subphases !== false
          return (
            <g key={`b${i}`}>
              {summary ? (
                <path d={`M${bx} ${ry + 12} H${bx + bw} V${ry + 24} l-5 -5 H${bx + 5} l-5 5 Z`} fill={r.color}
                  stroke={dragging('phase', r.phase.id) ? C.ink : 'none'} strokeWidth={1.5} />
              ) : (
                <rect x={bx} y={ry + 10} width={bw} height={16} rx={3} fill={r.color}
                  stroke={dragging('phase', r.phase.id) ? C.ink : 'none'} strokeWidth={1.5} />
              )}
              {editable && !kids && <rect x={bx + 3} y={ry + 15} width={2} height={6} rx={1} fill="#fff" opacity={0.6} pointerEvents="none" />}
              {editable && !kids && <rect x={bx + bw - 5} y={ry + 15} width={2} height={6} rx={1} fill="#fff" opacity={0.6} pointerEvents="none" />}
              {handles('phase', r.phase.id, bx, bw, ry + 6, 24, !kids)}
              {dragging('phase', r.phase.id) && dragLabel(bx, bw, ry + 18, `${shortDate(ps)} – ${shortDate(pe)}`)}
            </g>
          )
        }
        if (r.kind !== 'task') return null
        const task = r.task
        const done = task.status === 'done'
        const cy = ry + nameH[i] / 2
        const [ts, te] = taskDates(task)
        if ((!ts || !te) && task.kind === 'item') {
          // A checklist line with no dates of its own: a faint bar across its parent's dates.
          let up = task.parent_id ? byId.get(task.parent_id) : undefined
          let span: [string | null, string | null] = [null, null]
          for (let n = 0; up && n < 8; n++) {
            span = taskDates(up)
            if (span[0] && span[1]) break
            up = up.parent_id ? byId.get(up.parent_id) : undefined
          }
          if (!span[0] || !span[1]) return null
          const fx = x(span[0]), fw = Math.max(3, xEnd(span[1]) - fx)
          return (
            <g key={`b${i}`} pointerEvents="none">
              <title>{`${plainText(task.title)}: no dates of its own (shown across ${shortDate(span[0])} – ${shortDate(span[1])})`}</title>
              <rect x={fx} y={cy - 3} width={fw} height={6} rx={2} fill={r.color} opacity={done ? 0.12 : 0.22} />
            </g>
          )
        }
        if (!ts || !te) {
          // Not placed yet: the whole row is the place to click.
          if (!editable || pres || (task as ShownTask)._rolled) return null
          const pl = place?.id === task.id ? place : null
          const [a, b] = pl ? (pl.a <= pl.b ? [pl.a, pl.b] : [pl.b, pl.a]) : ['', '']
          return (
            <g key={`b${i}`} className="placer">
              <rect x={x0} y={ry + 1} width={cw} height={rowH[i] - 2} fill={C.accent} opacity={pl ? 0.06 : 0.035} rx={3}
                style={{ cursor: 'crosshair', touchAction: 'none' }} data-drag={`place:${task.id}`} onPointerDown={(e) => startPlace(e, task.id)} />
              {pl && (task.is_milestone
                ? <rect x={x(pl.a) + dayW / 2 - 5.5} y={cy - 5.5} width={11} height={11} fill={C.accent} transform={`rotate(45 ${x(pl.a) + dayW / 2} ${cy})`} pointerEvents="none" />
                : <rect x={x(a)} y={cy - 4} width={Math.max(dayW, xEnd(b) - x(a))} height={8} rx={2} fill={C.accent} opacity={0.75} pointerEvents="none" />)}
              {pl
                ? dragLabel(task.is_milestone ? x(pl.a) : x(a), task.is_milestone ? 12 : Math.max(dayW, xEnd(b) - x(a)), cy, task.is_milestone || a === b ? shortDate(pl.a) : `${shortDate(a)} – ${shortDate(b)}`)
                : <text x={x0 + 10} y={cy + 4} fontSize={11} fill={C.accent} pointerEvents="none">
                    {task.is_milestone ? 'Click the day this milestone falls on' : 'Click where it starts, or drag across its dates'}
                  </text>}
            </g>
          )
        }
        const active = dragging('task', task.id)
        if (task.is_milestone) {
          const cx = x(te) + dayW / 2
          return (
            <g key={`b${i}`} opacity={done && !pres ? 0.55 : 1}>
              <rect x={cx - 5.5} y={cy - 5.5} width={11} height={11} fill={active ? C.accent : milestoneColor(task.milestone_type, C.ink, msTypes)} transform={`rotate(45 ${cx} ${cy})`} />
              {!active && <text x={cx + 12} y={cy + 4} fontSize={11} fill={C.muted} pointerEvents="none">{shortDate(te)}</text>}
              {/* Grab the diamond or its date label to move it. */}
              {handles('task', task.id, cx - 12, 12 + 12 + shortDate(te).length * 6.5, cy - 11, 22, false)}
              {active && dragLabel(cx - 6, 12, cy, shortDate(te))}
            </g>
          )
        }
        const bx = x(ts), bw = Math.max(3, xEnd(te) - bx)
        if ((task as ShownTask)._rolled) {
          // Spans what's under it: a summary bracket that moves the whole branch.
          return (
            <g key={`b${i}`} opacity={done ? 0.5 : 1}>
              <rect x={bx} y={cy - 3} width={bw} height={6} rx={1} fill={r.color} stroke={active ? C.ink : 'none'} />
              <path d={`M${bx} ${cy - 3} v10 l5 -4 z M${bx + bw} ${cy - 3} v10 l-5 -4 z`} fill={r.color} />
              {handles('task', task.id, bx, bw, cy - 10, 20, false)}
              {active && dragLabel(bx, bw, cy, `${shortDate(ts)} – ${shortDate(te)}`)}
            </g>
          )
        }
        return (
          <g key={`b${i}`}>
            <rect x={bx} y={cy - 4} width={bw} height={8} rx={2} fill={r.color} opacity={active ? 0.9 : done ? 0.35 : 0.6}
              stroke={active ? C.ink : 'none'} strokeWidth={1} />
            {handles('task', task.id, bx, bw, cy - 10, 20, true)}
            {active && dragLabel(bx, bw, cy, `${shortDate(ts)} – ${shortDate(te)}`)}
          </g>
        )
      })}
      </g>
      <line x1={M} x2={W - M} y1={rowsBottom} y2={rowsBottom} stroke={C.lineStrong} />

      {/* Working view: hover the line under (or between) rows in the label column for a "+" that adds right there. */}
      {editable && onSeam && !pres && !setup && rows.map((r, i) => {
        if (r.kind !== 'phase' && r.kind !== 'task' && r.kind !== 'zone') return null
        const phaseOfRow = r.kind === 'task' ? sorted.find((p) => p.id === r.task.phase_id) : r.phase
        if (!phaseOfRow) return null
        const next = rows[i + 1]
        // A phase heading directly over its zone heading needs no line of its own.
        if (r.kind === 'phase' && next?.kind === 'zone') return null
        const h = rowH[i]
        const ly = rowY[i] + h
        // The zone this line sits in: the nearest zone heading above it in the same phase.
        let zone: ChartSeam['zone'] = null
        for (let j = i; j >= 0; j--) { const q = rows[j]; if (q.kind === 'zone') { zone = q.zone; break } if (q.kind === 'phase') break }
        const above = r.kind === 'task' ? r.task : null
        const below = next?.kind === 'task' && next.task.phase_id === phaseOfRow.id ? next.task : null
        return (
          <g key={`seam-${i}`} className="sched-seam" onClick={(e) => { e.stopPropagation(); onSeam({ phase: phaseOfRow, above, below, zone, clientX: e.clientX, clientY: e.clientY }) }}>
            <rect x={M} y={ly - 5} width={x0 - M} height={10} fill="transparent" style={{ cursor: 'pointer' }} />
            <g className="seam-vis" pointerEvents="none">
              <line x1={M + 22} x2={x0 - 6} y1={ly} y2={ly} stroke={C.accent} strokeWidth={1.5} />
              <circle cx={M + 14} cy={ly} r={7} fill={C.accent} />
              <path d={`M${M + 10.5} ${ly}h7M${M + 14} ${ly - 3.5}v7`} stroke="#fff" strokeWidth={1.6} strokeLinecap="round" />
            </g>
          </g>
        )
      })}

      {/* Presentation setup: a wash over everything the presentation won't show, and a click target on each row
          (on top, so nothing drags while choosing). Tasks in a hidden phase are hidden with it. */}
      {setup && rows.map((r, i) => {
        if (r.kind !== 'phase' && r.kind !== 'task') return null
        const ry = rowY[i], h = rowH[i]
        const phaseOf = r.kind === 'task' ? sorted.find((p) => p.id === r.task.phase_id) : r.phase
        const phaseOn = !phaseOf || phaseOf.client_visible
        const on = r.kind === 'phase' ? r.phase.client_visible : phaseOn && presented(r.task)
        const label = r.kind === 'phase'
          ? `${r.phase.name}: ${on ? 'shown in the presentation (click to hide)' : 'hidden from the presentation (click to show)'}`
          : `${plainText(r.task.title)}: ${on ? 'shown in the presentation (click to hide)' : !phaseOn ? 'its phase is hidden, so it is too (click the phase first)' : 'not in the presentation (click to show)'}`
        return (
          <g key={`setup${i}`} className={`setup-row${on ? ' on' : ' off'}`} style={{ cursor: r.kind === 'task' && !phaseOn ? 'not-allowed' : 'pointer' }}
            onClick={() => { if (r.kind === 'phase') onTogglePhase?.(r.phase); else if (phaseOn) onTogglePresented?.(r.task) }}>
            <title>{label}</title>
            <rect x={M} y={ry} width={W - 2 * M} height={h} fill={on ? 'transparent' : C.bg} opacity={on ? 1 : 0.68} />
            <rect className="setup-hover" x={M + 0.5} y={ry + 0.5} width={W - 2 * M - 1} height={h - 1} rx={3} fill="none" stroke={C.accent} strokeWidth={1.5} />
          </g>
        )
      })}

      {todayEl}

      {/* Page breaks (exports continuing onto more pages): blank below the last row on a page, and the date header again
          at the top of the next. */}
      {gaps.map((g, k) => (
        <g key={`gap${k}`} pointerEvents="none">
          <rect x={-W} y={g.from} width={3 * W} height={g.top - g.from} fill={C.bg} />
          {g.from > rowsTop && <line x1={M} x2={W - M} y1={g.from} y2={g.from} stroke={C.lineStrong} />}
          {pageTops.includes(g.top) && (
            <>
              <rect x={-W} y={g.top} width={3 * W} height={headH} fill={C.bg} />
              <clipPath id={`${cid}-h${k}`}><rect x={0} y={g.top} width={W} height={headH} /></clipPath>
              <g clipPath={`url(#${cid}-h${k})`}><g transform={`translate(0 ${g.top - axisTop})`}>{axisEl}{todayEl}</g></g>
              <line x1={M} x2={W - M} y1={g.top + headH} y2={g.top + headH} stroke={C.lineStrong} />
            </>
          )}
        </g>
      ))}

      {/* On screen: drag the line between the names and the timeline to widen or narrow the names column. */}
      {onLabelW && !setup && (
        <g className={`label-split${split !== null ? ' on' : ''}`} data-split="1">
          <title>Drag to widen or narrow the names column (exports use the same width). Double-click to reset.</title>
          <rect x={x0 - 6} y={axisTop} width={10} height={rowsBottom - axisTop} fill="transparent" style={{ cursor: 'col-resize', touchAction: 'none' }}
            onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); inner.current?.setPointerCapture(e.pointerId); setSplit(LABEL) }}
            onDoubleClick={(e) => { e.stopPropagation(); onLabelW(DEFAULT_LABEL) }} />
          <line className="split-line" x1={x0 - 1} x2={x0 - 1} y1={axisTop} y2={rowsBottom} stroke={C.accent} strokeWidth={2} pointerEvents="none" />
          {split !== null && (
            <g pointerEvents="none">
              <rect x={x0 - 44} y={rowsTop + 6} width={88} height={18} rx={9} fill={C.accent} />
              <text x={x0} y={rowsTop + 19} fontSize={10.5} fontWeight={600} fill={C.onAccent} textAnchor="middle">{`Names ${Math.round((LABEL / DEFAULT_LABEL) * 100)}%`}</text>
            </g>
          )}
        </g>
      )}

      {!has && <text x={x0 + cw / 2} y={rowsTop + 40} fontSize={14} fill={C.muted} textAnchor="middle">Nothing to show yet.</text>}

      {/* Legend and footer */}
      <g transform={`translate(${M}, ${footY + 34})`} fontSize={11} fill={C.muted}>
        <rect x={0} y={-9} width={26} height={12} rx={3} fill={palette[Math.min(2, palette.length - 1)]} />
        <text x={34} y={1}>Phase</text>
        <rect x={86} y={-6} width={26} height={7} rx={2} fill={palette[Math.min(2, palette.length - 1)]} opacity={0.6} />
        <text x={120} y={1}>{pres ? 'Activity' : 'Task'}</text>
        {legendMarks.map((m) => {
          // On screen, a milestone type's legend entry can be clicked to change its colour for this project.
          const pick = onLegendMilestone && m.kind === 'diamond' && m.key !== 'ms' ? (e: { clientX: number; clientY: number }) => onLegendMilestone(m.key as MilestoneType, { x: e.clientX, y: e.clientY }) : undefined
          return (
          <g key={m.key} className={pick ? 'legend-pick' : undefined} style={pick ? { cursor: 'pointer' } : undefined} onClick={pick}>
            {pick && <title>{`Rename “${m.label}” or change its colour for this project`}</title>}
            {pick && <rect x={m.x - 6} y={-14} width={24 + m.label.length * 6.3} height={20} fill="transparent" />}
            {m.kind === 'diamond'
              ? <rect x={m.x} y={-8} width={9} height={9} fill={m.color} transform={`rotate(45 ${m.x + 4.5} -3.5)`} />
              : <line x1={m.x + 4} x2={m.x + 4} y1={-10} y2={4} stroke={C.accent} strokeWidth={1.4} strokeDasharray="4 3" />}
            <text x={m.x + 18} y={1}>{m.label}</text>
          </g>
          )
        })}
        <text x={W - 2 * M} y={1} textAnchor="end">
          {pres ? '' : 'Working schedule. Initials show who is assigned.'}
        </text>
      </g>
    </>
    )
  }
  // Printing a schedule that continues onto more pages: one page each, cut between rows (a drawing can't be split
  // across printed pages by the browser). The whole drawing stays for the preview and PNG.
  const drawH = H - cutBottom - viewY
  const slices = sliced && pageH ? Array.from({ length: Math.max(1, Math.ceil(drawH / pageH - 0.001)) }, (_, k) => [viewY + k * pageH, Math.min(pageH, drawH - k * pageH)] as const) : null

  return (
    <>
    {stickyAxis}
    <svg
      ref={(el) => { inner.current = el; svgRef?.(el) }}
      className={slices ? 'xp-full' : undefined}
      xmlns="http://www.w3.org/2000/svg" viewBox={`${viewX} ${viewY} ${viewW} ${H - cutBottom - viewY}`} width="100%"
      style={{ display: 'block', height: 'auto', userSelect: editable ? 'none' : undefined, touchAction: editable ? 'pan-y' : undefined }}
      fontFamily={C.font} role="img" aria-label={`${project.name} schedule`}
      data-rows={`${axisTop} ${rowsBottom}`} data-page={pageH ?? ''}
      onPointerMove={onMove} onPointerUp={endDrag} onPointerCancel={() => { setSplit(null); setDrag(null); setPlace(null); setOrder(null); pan.current = null; setPanning(false) }}
      onWheel={onPan ? (e) => {
        // Sideways scrolling (trackpad swipe, Shift+wheel) moves through time in the zoomed views.
        const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0
        if (!dx) return
        wheelAcc.current += dx
        const pxPerDay = Math.max(4, dayW * ((inner.current?.getBoundingClientRect().width ?? W) / W))
        const days = Math.trunc(wheelAcc.current / pxPerDay)
        if (days) { wheelAcc.current -= days * pxPerDay; onPan(days) }
      } : undefined}
      onContextMenu={onContextAt && !setup ? (e) => { e.preventDefault(); e.stopPropagation(); onContextAt(spotAt(e.clientX, e.clientY)) } : undefined}
      onDoubleClick={onAddAt && !setup ? (e) => {
        if (!(e.target as Element).closest('[data-pan]')) return
        const spot = spotAt(e.clientX, e.clientY)
        if (spot.phase) onAddAt(spot.phase, spot.date)
      } : undefined}
    >
      {body()}
    </svg>
    {slices?.map(([top, h], k) => (
      <div key={`slice${k}`} className="xp-print-page xp-slice-page">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox={`${viewX} ${top} ${viewW} ${h}`} width="100%" style={{ display: 'block', height: 'auto' }} fontFamily={C.font}>
          {body(`-p${k}`)}
        </svg>
      </div>
    ))}
    </>
  )
}

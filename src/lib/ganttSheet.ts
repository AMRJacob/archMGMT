import type { Phase, Task } from './types.ts'
import { addDays, formatDate, today } from './dates.ts'
import { parseRuns, plainText } from './richText.ts'
import { milestoneColor, type MilestoneTypeInfo } from './milestones.ts'

/*
 * The schedule as a Gantt chart in a spreadsheet (.xlsx), for Google Sheets or Excel (Jacob, 12/17/2026).
 * One row per phase and item, in the order the timeline shows them; one column per week. Bars are filled cells in
 * the phase colour (phases solid, their work lighter), milestones a ◆ in their type's colour. Names keep their bold /
 * underline, and each item's description is in the Notes column. Opening the file in Google Drive makes it a Google
 * Sheet with the colours kept.
 */

export interface GanttSheetInput {
  title: string
  phases: Phase[]
  /** The items as the timeline shows them (dates rolled up, _depth for indent). */
  tasks: (Task & { _depth?: number })[]
  phaseColor: Map<string, string>
  milestoneTypes: MilestoneTypeInfo[]
  /** Leave out the Notes column. */
  noNotes?: boolean
}

const hexOk = (c: string | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : '#868e96')
const argb = (c: string) => 'FF' + hexOk(c).slice(1).toUpperCase()
/** A colour mixed with white (amount 0..1 of the colour kept). */
function tint(c: string, keep: number): string {
  const h = hexOk(c)
  const ch = (i: number) => Math.round(255 - (255 - parseInt(h.slice(i, i + 2), 16)) * keep).toString(16).padStart(2, '0')
  return `#${ch(1)}${ch(3)}${ch(5)}`
}
/** Monday on or before a date. */
function mondayOf(iso: string): string {
  const d = new Date(iso + 'T12:00:00')
  return addDays(iso, -((d.getDay() + 6) % 7))
}
const span = (t: { start_date: string | null; due_date: string | null }): [string, string] | null => {
  const a = t.start_date ?? t.due_date, b = t.due_date ?? t.start_date
  return a && b ? (a <= b ? [a, b] : [b, a]) : null
}
/** A plain calendar date for the spreadsheet (no time of day, whatever the time zone). */
const day = (iso: string) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)))
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export async function ganttSheet(input: GanttSheetInput): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs')
  const phases = [...input.phases].sort((a, b) => a.sort_order - b.sort_order || a.start_date.localeCompare(b.start_date))

  // Rows in timeline order: each phase, then its items (in the order given, i.e. the timeline's).
  type Row = { phase: Phase; task?: Task & { _depth?: number } }
  const rows: Row[] = []
  for (const p of phases) {
    rows.push({ phase: p })
    for (const t of input.tasks.filter((x) => x.phase_id === p.id)) rows.push({ phase: p, task: t })
  }

  // Weeks from the first to the last date.
  const dates = rows.flatMap((r) => { const s = r.task ? span(r.task) : [r.phase.start_date, r.phase.end_date] as [string, string]; return s ? s : [] }).sort()
  const first = mondayOf(dates[0] ?? today()), last = dates[dates.length - 1] ?? today()
  const weeks: string[] = []
  for (let w = first; w <= last; w = addDays(w, 7)) weeks.push(w)

  const wb = new ExcelJS.Workbook()
  wb.creator = 'archMGMT'
  const ws = wb.addWorksheet('Schedule', { views: [{ state: 'frozen', xSplit: 3, ySplit: 4, showGridLines: false }] })
  const W0 = 4 // first week column
  const notesCol = W0 + weeks.length
  ws.getColumn(1).width = 46
  ws.getColumn(2).width = 11
  ws.getColumn(3).width = 11
  for (let i = 0; i < weeks.length; i++) ws.getColumn(W0 + i).width = 3.2
  if (!input.noNotes) ws.getColumn(notesCol).width = 70

  const thin = { style: 'thin' as const, color: { argb: 'FFDEE2E6' } }
  ws.getCell(1, 1).value = input.title
  ws.getCell(1, 1).font = { bold: true, size: 14 }
  ws.getCell(2, 1).value = `Exported ${formatDate(today())}. Preliminary dates unless noted.`
  ws.getCell(2, 1).font = { size: 9, color: { argb: 'FF868E96' } }

  // Month labels above the week starts.
  const head = (r: number, c: number, v: string) => {
    const cell = ws.getCell(r, c)
    cell.value = v
    cell.font = { bold: true, size: 9 }
    cell.alignment = { vertical: 'middle' }
    cell.border = { bottom: thin }
  }
  head(4, 1, 'Item'); head(4, 2, 'Start'); head(4, 3, 'End')
  if (!input.noNotes) head(4, notesCol, 'Notes')
  const thisWeek = mondayOf(today())
  let monthStart = 0
  weeks.forEach((w, i) => {
    const c = ws.getCell(4, W0 + i)
    c.value = Number(w.slice(8, 10))
    c.font = { size: 8, color: { argb: 'FF868E96' } }
    c.alignment = { horizontal: 'center' }
    c.border = { bottom: thin }
    if (w === thisWeek) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE3E3' } }
    const m = w.slice(0, 7)
    if (i === weeks.length - 1 || weeks[i + 1].slice(0, 7) !== m) {
      const r3 = ws.getCell(3, W0 + monthStart)
      r3.value = `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
      r3.font = { bold: true, size: 9 }
      if (i > monthStart) ws.mergeCells(3, W0 + monthStart, 3, W0 + i)
      for (let k = monthStart; k <= i; k++) ws.getCell(3, W0 + k).border = { left: k === monthStart ? thin : undefined }
      monthStart = i + 1
    }
  })

  rows.forEach((r, i) => {
    const row = ws.getRow(5 + i)
    const color = input.phaseColor.get(r.phase.id) ?? '#868e96'
    const t = r.task
    const name = t ? t.title : r.phase.name
    const nameCell = row.getCell(1)
    const runs = parseRuns(name)
    const base = { size: 10, bold: !t }
    nameCell.value = runs.some((x) => x.b || x.u)
      ? { richText: runs.map((x) => ({ text: x.t, font: { ...base, bold: base.bold || x.b, underline: x.u } })) }
      : plainText(name)
    if (runs.every((x) => !x.b && !x.u)) nameCell.font = base
    nameCell.alignment = { indent: t ? 1 + Math.min(4, t._depth ?? 0) : 0, vertical: 'top' }
    const s = t ? span(t) : [r.phase.start_date, r.phase.end_date] as [string, string]
    if (s) {
      row.getCell(2).value = t?.is_milestone ? null : day(s[0])
      row.getCell(3).value = day(s[1])
      for (const c of [2, 3]) { row.getCell(c).numFmt = 'mmm d, yyyy'; row.getCell(c).font = { size: 9 }; row.getCell(c).alignment = { vertical: 'top' } }
    }
    if (!t) {
      for (let c = 1; c <= (input.noNotes ? notesCol - 1 : notesCol); c++) row.getCell(c).border = { top: thin }
    }
    // Bars and milestones.
    if (s) {
      weeks.forEach((w, k) => {
        const we = addDays(w, 6)
        if (s[1] < w || s[0] > we) return
        const cell = row.getCell(W0 + k)
        if (t?.is_milestone) {
          cell.value = '◆'
          cell.alignment = { horizontal: 'center', vertical: 'middle' }
          cell.font = { size: 10, color: { argb: argb(milestoneColor(t.milestone_type, '#212529', input.milestoneTypes)) } }
        } else {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(t ? tint(color, 0.55) : color) } }
        }
      })
    }
    if (!input.noNotes && t?.notes) {
      const n = row.getCell(notesCol)
      n.value = plainText(t.notes)
      n.font = { size: 9, color: { argb: 'FF495057' } }
      n.alignment = { wrapText: true, vertical: 'top' }
    }
  })

  // A key for the milestone types used.
  const used = input.milestoneTypes.filter((m) => rows.some((r) => r.task?.is_milestone && r.task.milestone_type === m.value))
  if (used.length) {
    const kr = 5 + rows.length + 1
    ws.getCell(kr, 1).value = 'Milestones'
    ws.getCell(kr, 1).font = { bold: true, size: 9 }
    used.forEach((m, i) => {
      const c = ws.getCell(kr + 1 + i, 1)
      c.value = { richText: [{ text: '◆ ', font: { size: 10, color: { argb: argb(m.color) } } }, { text: m.label, font: { size: 9 } }] }
    })
  }
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

import type { MilestoneType } from './milestones.ts'
import { childrenOf, kindOf, type Tree } from './tree.ts'
import type { Task } from './types.ts'

/**
 * What the schedule shows, as a row of filters (the same in the working and presentation views):
 *  - General work, a slider: Phases → Tasks → Subtasks.
 *  - Sheets (on / off), with a slider: Sheets → Views → View tasks.
 *  - Specs (on / off), with a slider: Sections → Tasks → Subtasks.
 *  - Milestones: all, none, or some types.
 * Arrows on the timeline open or close one row at a time on top of this, until the filters change.
 */
export type Stop = 0 | 1 | 2
export interface ViewFilter {
  tasks: Stop
  sheets: boolean
  sheetLevel: Stop
  specs: boolean
  specLevel: Stop
  milestones: 'all' | 'none' | MilestoneType[]
}

export const WORKING_DEFAULT: ViewFilter = { tasks: 1, sheets: true, sheetLevel: 0, specs: true, specLevel: 0, milestones: 'all' }
/** The presentation view starts at less detail: phases and milestones (plus anything picked by hand). */
export const PRESENTATION_DEFAULT: ViewFilter = { tasks: 0, sheets: false, sheetLevel: 0, specs: false, specLevel: 0, milestones: 'all' }

export const TASK_STOPS = ['Phases', 'Tasks', 'Subtasks'] as const
export const SHEET_STOPS = ['Sheets', 'Views', 'View tasks'] as const
export const SPEC_STOPS = ['Sections', 'Tasks', 'Subtasks'] as const

const stop = (v: unknown, d: Stop): Stop => (v === 0 || v === 1 || v === 2 ? v : d)
/** A saved filter read safely (anything missing takes the default). */
export function readFilter(v: unknown, d: ViewFilter): ViewFilter {
  const f = (v && typeof v === 'object' ? v : {}) as Partial<ViewFilter>
  const ms = f.milestones
  return {
    tasks: stop(f.tasks, d.tasks), sheets: typeof f.sheets === 'boolean' ? f.sheets : d.sheets, sheetLevel: stop(f.sheetLevel, d.sheetLevel),
    specs: typeof f.specs === 'boolean' ? f.specs : d.specs, specLevel: stop(f.specLevel, d.specLevel),
    milestones: ms === 'all' || ms === 'none' || Array.isArray(ms) ? ms : d.milestones,
  }
}
export function parseFilter(s: string | null, d: ViewFilter): ViewFilter {
  try { return readFilter(JSON.parse(s ?? ''), d) } catch { return d }
}
export const sameFilter = (a: ViewFilter, b: ViewFilter) => JSON.stringify(a) === JSON.stringify(b)

/** Where a row sits: which kind of work it belongs to, and how far down (0 = a sheet or section itself). */
export function placeOf(t: Task, parentOf: (id: string) => Task | undefined): { group: 'tasks' | 'sheets' | 'manual'; stop: number } {
  // Walk up to the sheet or section it's in (if any), counting levels.
  let cur: Task | undefined = t, d = 0
  while (cur && d < 12) {
    const k = kindOf(cur)
    if (k === 'sheet') return { group: 'sheets', stop: d }
    if (k === 'section') return { group: 'manual', stop: d }
    cur = cur.parent_id ? parentOf(cur.parent_id) : undefined
    d++
  }
  // General work: tasks (at any depth) are the Tasks stop, their checklist lines the Subtasks stop.
  return { group: 'tasks', stop: kindOf(t) === 'item' ? 2 : 1 }
}

export function milestoneShown(f: ViewFilter, t: Task): boolean {
  const ms = f.milestones
  return ms === 'all' || (Array.isArray(ms) && ms.includes(t.milestone_type as MilestoneType))
}

/** Would the filters alone show this row (its parents aside)? */
export function passes(f: ViewFilter, t: Task, parentOf: (id: string) => Task | undefined): boolean {
  if (t.is_milestone) return milestoneShown(f, t)
  const p = placeOf(t, parentOf)
  if (p.group === 'tasks') return f.tasks >= p.stop
  if (p.group === 'sheets') return f.sheets && f.sheetLevel >= Math.min(2, p.stop)
  return f.specs && f.specLevel >= Math.min(2, p.stop)
}

/**
 * The rows to show, in tree order with depth: those the filters pass whose parents show, with the arrows' hand-set
 * states on top (a row opened by hand shows everything directly under it; closed by hand, nothing). A phase closed
 * keeps only its milestones. `frontier` marks the lowest shown row on each branch (what the calendar and board show).
 */
export function visibleByFilter(
  tree: Tree,
  f: ViewFilter,
  taskOpen: (id: string) => boolean | undefined = () => undefined,
  phaseOpen: (phaseId: string | null) => boolean = () => true,
): { task: Task; depth: number; frontier: boolean; fold?: 'open' | 'closed' }[] {
  const parentOf = (id: string) => tree.byId.get(id)
  const ok = (t: Task) => passes(f, t, parentOf)
  const out: { task: Task; depth: number; frontier: boolean; fold?: 'open' | 'closed' }[] = []
  const walk = (pid: string | null, depth: number, forced: boolean) => {
    for (const t of childrenOf(tree, pid)) {
      if (pid === null && !phaseOpen(t.phase_id)) {
        if (t.is_milestone && ok(t)) out.push({ task: t, depth: 0, frontier: true })
        continue
      }
      if (!forced && !ok(t)) continue
      const kids = childrenOf(tree, t.id)
      const hand = taskOpen(t.id)
      const open = kids.length > 0 && (hand ?? kids.some(ok))
      out.push({ task: t, depth, frontier: !open, fold: kids.length ? (open ? 'open' : 'closed') : undefined })
      if (open) walk(t.id, depth + 1, hand === true)
    }
  }
  walk(null, 0, false)
  return out
}

/**
 * The presentation view: every row the filters pass or that was picked by hand, minus rows hidden by hand, in tree
 * order. A picked row shows even when its parent doesn't; its depth counts only the parents that show.
 */
export function presentedRows(tree: Tree, shown: (t: Task) => boolean): { task: Task; depth: number }[] {
  const out: { task: Task; depth: number }[] = []
  const walk = (pid: string | null, depth: number) => {
    for (const t of childrenOf(tree, pid)) {
      const on = shown(t)
      if (on) out.push({ task: t, depth })
      walk(t.id, on ? depth + 1 : depth)
    }
  }
  walk(null, 0)
  return out
}

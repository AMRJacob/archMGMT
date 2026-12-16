import type { MilestoneType } from './milestones.ts'
import type { Project, Task } from './types.ts'
import { passes, PRESENTATION_DEFAULT, readFilter, type ViewFilter } from './viewFilter.ts'

/**
 * What the presentation view shows. Rules pick whole groups (milestones, sheets, top-level tasks);
 * single items can be added (tasks.client_visible) or hidden (hidden ids) on top of the rules.
 */
export interface PresentationRules {
  /** 'all' milestones, 'none', or only these types. */
  milestones: 'all' | 'none' | MilestoneType[]
  sheets: boolean
  /** Tasks directly in a phase (not under a sheet or view). */
  tasks: boolean
  /** Shown by the rules but hidden by hand. */
  hidden: string[]
  /** Presentation view: long task names wrap onto more lines instead of being cut short. */
  wrap?: boolean
  /** Timeline (both views and exports): very light shading on every other row. */
  stripes?: boolean
  /** Presentation view: each task's notes under its name. Off by default (notes are often internal). */
  notes?: boolean
  /** The presentation view's filters (the same kind as the working view's). Older projects have only the fields above. */
  filter?: ViewFilter
}

export const DEFAULT_RULES: PresentationRules = { milestones: 'all', sheets: false, tasks: false, hidden: [] }

export function rulesOf(p: Pick<Project, 'presentation'> | null | undefined): PresentationRules {
  const r = (p?.presentation ?? {}) as Partial<PresentationRules>
  return { ...DEFAULT_RULES, ...r, hidden: Array.isArray(r.hidden) ? r.hidden : [] }
}

/** The presentation view's filters: saved ones, or (older projects) made from the old milestones / sheets / tasks rules. */
export function presFilter(r: PresentationRules): ViewFilter {
  if (r.filter) return readFilter(r.filter, PRESENTATION_DEFAULT)
  return { ...PRESENTATION_DEFAULT, tasks: r.tasks ? 1 : 0, sheets: r.sheets, milestones: r.milestones }
}

const noParents = () => undefined
/** Would the filters alone show this? (`parentOf` finds a row's parent, to tell sheet and spec work apart.) */
export function ruleMatch(r: PresentationRules, t: Task, parentOf: (id: string) => Task | undefined = noParents): boolean {
  return passes(presFilter(r), t, parentOf)
}

export function isPresented(r: PresentationRules, t: Task, parentOf?: (id: string) => Task | undefined): boolean {
  if (r.hidden.includes(t.id)) return false
  return t.client_visible || ruleMatch(r, t, parentOf)
}

/** The changes that flip one item in or out of the presentation view. */
export function togglePresented(r: PresentationRules, t: Task, parentOf?: (id: string) => Task | undefined): { task?: Partial<Task>; rules?: PresentationRules } {
  if (isPresented(r, t, parentOf)) {
    const out: { task?: Partial<Task>; rules?: PresentationRules } = {}
    if (t.client_visible) out.task = { client_visible: false }
    if (ruleMatch(r, t, parentOf)) out.rules = { ...r, hidden: [...r.hidden, t.id] }
    return out
  }
  const out: { task?: Partial<Task>; rules?: PresentationRules } = {}
  if (r.hidden.includes(t.id)) out.rules = { ...r, hidden: r.hidden.filter((x) => x !== t.id) }
  if (!ruleMatch(r, t, parentOf) && !t.client_visible) out.task = { client_visible: true }
  return out
}

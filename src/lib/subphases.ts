import type { Phase, Task } from './types.ts'

/**
 * Subphases: a phase can sit inside another phase, one level deep (e.g. Predevelopment holding a grant's
 * Mobilization, Procurement and Site Investigations). The parent's switch "Show subphases" (shared) decides how
 * views show it:
 *  - on: the parent as a summary bar spanning its subphases, then each subphase as its own phase;
 *  - off: the parent as one phase holding all of its subphases' work.
 * Views get display copies from here; edits always go to the real rows.
 */

/** A phase as a view shows it. */
export type ShownPhase = Phase & {
  /** A subphase, shown under its parent. */
  _sub?: boolean
  /** A parent with subphases: its dates are its subphases' span. */
  _kids?: number
}

const byOrder = (a: Phase, b: Phase) => a.sort_order - b.sort_order || a.start_date.localeCompare(b.start_date)

/** A phase's parent, if it has one that exists (a subphase whose parent is gone counts as an ordinary phase). */
function parentOf(phases: Phase[], p: Phase): Phase | undefined {
  return p.parent_id ? phases.find((x) => x.id === p.parent_id && !x.parent_id) : undefined
}

/** Ordinary (top-level) phases, in order. */
export function topPhases(phases: Phase[]): Phase[] {
  return phases.filter((p) => !parentOf(phases, p)).sort(byOrder)
}

/** A phase's subphases, in order. */
export function subphasesOf(phases: Phase[], id: string): Phase[] {
  return phases.filter((p) => p.parent_id === id).sort(byOrder)
}

export const showsSubphases = (p: Phase) => p.show_subphases !== false

type Dated = Pick<Task, 'phase_id' | 'start_date' | 'due_date'>
/** The dates of the work filed in a phase (its tasks, sheets, milestones…), or null when none is dated. */
export function workSpan(tasks: Dated[], phaseId: string): [string, string] | null {
  let lo: string | null = null, hi: string | null = null
  for (const t of tasks) {
    if (t.phase_id !== phaseId) continue
    const s = t.start_date ?? t.due_date, e = t.due_date ?? t.start_date
    if (!s || !e) continue
    if (!lo || s < lo) lo = s
    if (!hi || e > hi) hi = e
  }
  return lo && hi ? [lo, hi] : null
}

/**
 * A phase is never shorter than the work in it: its own dates, widened to cover its work. It can still run longer
 * (for contract dates the work doesn't fill yet).
 */
export function fitPhases<P extends Phase>(phases: P[], tasks: Dated[]): P[] {
  return phases.map((p) => {
    const w = workSpan(tasks, p.id)
    if (!w) return p
    const start_date = w[0] < p.start_date ? w[0] : p.start_date
    const end_date = w[1] > p.end_date ? w[1] : p.end_date
    return start_date === p.start_date && end_date === p.end_date ? p : { ...p, start_date, end_date }
  })
}

/** The dates a phase covers: a parent with subphases spans them (and any dates of its own outside them). */
export function spanOf(phases: Phase[], p: Phase): [string, string] {
  const kids = subphasesOf(phases, p.id)
  if (!kids.length) return [p.start_date, p.end_date]
  const starts = kids.map((k) => k.start_date).sort()
  const ends = kids.map((k) => k.end_date).sort()
  return [starts[0], ends[ends.length - 1]]
}

/** Every phase in display order (each parent followed by its subphases), whether or not they're shown. */
export function phaseOrder(phases: Phase[]): Phase[] {
  return topPhases(phases).flatMap((p) => [p, ...subphasesOf(phases, p.id)])
}

/**
 * The phases a view shows, in order, as copies: sort_order renumbered to the display order, parents dated by
 * their subphases, and the subphases of a parent with "Show subphases" off left out.
 */
export function displayPhases(allPhases: Phase[], tasks?: Dated[]): ShownPhase[] {
  // Each phase covers at least its work (when the work is given).
  const phases = tasks ? fitPhases(allPhases, tasks) : allPhases
  const out: ShownPhase[] = []
  for (const p of topPhases(phases)) {
    const kids = subphasesOf(phases, p.id)
    const [start_date, end_date] = spanOf(phases, p)
    out.push({ ...p, start_date, end_date, ...(kids.length ? { _kids: kids.length } : {}) })
    if (showsSubphases(p)) for (const k of kids) out.push({ ...k, _sub: true })
  }
  return out.map((p, i) => ({ ...p, sort_order: i }))
}

/** Where a phase's work shows: its own phase, or its parent when the parent's subphases are hidden. */
export function shownPhaseId(phases: Phase[]): (id: string | null) => string | null {
  const map = new Map<string, string>()
  for (const p of phases) {
    const par = parentOf(phases, p)
    if (par && !showsSubphases(par)) map.set(p.id, par.id)
  }
  return (id) => (id ? map.get(id) ?? id : id)
}

/** Copies of rows with their phase moved to where it shows (only the rows that change are copied). */
export function rollUp<T extends { phase_id: string | null }>(phases: Phase[], rows: T[]): T[] {
  const to = shownPhaseId(phases)
  return rows.map((r) => {
    const p = to(r.phase_id)
    return p === r.phase_id ? r : { ...r, phase_id: p }
  })
}

/** "Predevelopment › Mobilization" for a subphase, the plain name otherwise (phase pickers). */
export function phaseLabel(phases: Phase[], p: Phase): string {
  const par = parentOf(phases, p)
  return par ? `${par.name} › ${p.name}` : p.name
}

/** Phases a phase may be put inside: ordinary phases of its project other than itself, if it has no subphases. */
export function parentChoices(phases: Phase[], p: Phase): Phase[] {
  if (subphasesOf(phases, p.id).length) return []
  return topPhases(phases).filter((x) => x.id !== p.id && x.project_id === p.project_id)
}
